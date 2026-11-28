# service-node14: expected NEXUS results (DRAFT)

Status: **derived by reading** `nexus/src/detect/rules.ts` and `nexus/src/detect/index.ts`. **Not run** (no Node.js was available to the author). Before this becomes a golden test, run `nexus detect <this dir>` and compare. Order of findings is not asserted: compare as a set.

Synthetic fixture. No real data. The only secret-like value is the fake string `synthetic-passphrase-not-real`.

## 0. Reconciled with the engine (T31, 2026-11-28)

The draft below (sections 1 to 5, kept as history) was derived by reading `rules.ts`. In T31 it was run: `nexus detect`, `nexus run` (dry run) and `npm test` on Node 24.22.3. `test/fixtures-services.test.ts` reads ONLY the `csv`, `csv-unproven` and `csv-recipes` blocks and the "Reconciled countsBySeverity" line of this section and compares them with what NEXUS prints, as sets. Every difference from the draft was checked against the fixture source and judged to be the engine being right (a rule added after the draft, or a corrected severity); none was adjusted to make the test pass.

```csv
file,line,ruleId
Dockerfile,1,NX-R047
src/crypto-util.js,8,NX-R001
src/crypto-util.js,13,NX-R001
src/crypto-util.js,18,NX-R012
src/crypto-util.js,19,NX-R012
src/fsutil.js,6,NX-R005
src/fsutil.js,10,NX-R014
src/fsutil.js,14,NX-R013
src/fsutil.js,18,NX-R006
src/server.js,7,NX-R004
src/server.js,10,NX-R003
src/server.js,11,NX-R007
src/server.js,12,NX-R009
src/server.js,13,NX-R008
src/server.js,16,NX-R011
src/server.js,20,NX-R002
src/server.js,28,NX-R049
src/server.js,34,NX-R055
```
Reconciled countsBySeverity: must-fix 5, requires-testing 8, verify 4, recommended 1 (total 18).
```csv-unproven
file,line,reason

```
```csv-recipes
file,line,recipe,confidence,reason
src/fsutil.js,6,nexus.fs-access-constants,SAFE,namespace-binding
src/server.js,11,nexus.util-extend,SAFE,namespace-binding
src/server.js,12,nexus.util-is-array,SAFE,namespace-binding
src/server.js,24,nexus.slowbuffer,REVIEW,destructured-require
src/crypto-util.js,18,nexus.buffer-ctor-literal,REVIEW,argument-type-unknown
src/crypto-util.js,19,nexus.buffer-ctor-literal,SAFE,literal-to-from
src/fsutil.js,18,nexus.process-assert,REVIEW,process-assert-no-binding: process.assert() was removed in Node 23; import node:assert and call assert.ok(...).
src/server.js,10,nexus.url-parse,REVIEW,url-parse-review: url.parse() is deprecated (DEP0169); migrate to new URL(input[, base]) after verifying relative/query semantics.
```

Differences from the draft (the engine is right in each case):

| Where | Rule | Change | Why |
|---|---|---|---|
| Dockerfile:1 | NX-R047 | added | New config rule NX-R047 (T27): the Dockerfile base image is an alpine variant (musl libc). The draft predates config rules. Correct: the Dockerfile says `FROM node:<major>-alpine`. |
| src/crypto-util.js:18, 19 | NX-R012 | added | `new Buffer(...)` is reported by NX-R012 (added in T21, after the draft was written). Correct: the draft itself lists these lines as "no rule". |
| src/fsutil.js:10 | NX-R014 | added | `fs.rmdir(dir, { recursive: true })` is reported by NX-R014 (T21). The draft lists it as "no rule". |
| src/fsutil.js:14 | NX-R013 | added | `process.binding('constants')` is reported by NX-R013 (T21) as verify/REVIEW: the name is not one of the six bindings the official v24.0.0 notes say were unexposed, so it stays a person's decision. |
| src/server.js:13 | NX-R008 | severity verify -> must-fix | `util.log` was removed in Node 23 (DEP0059, End-of-Life). The draft followed the older "runtime-deprecated" wording; NX-R008 was corrected in T27. |
| src/server.js:28 | NX-R049 | added | A request made with the global agent (no agent option) is reported by NX-R049 (T38, after the draft was written), confidence UNPROVEN: the effect on a given upstream is not knowable statically. Correct: the call passes no agent. |
| src/server.js:34 | NX-R055 | added | `http.createServer` with no requestTimeout, headersTimeout or keepAliveTimeout anywhere in the file is reported by NX-R055 (T38, after the draft was written), confidence UNPROVEN. Correct: the file sets none. |

Recipes (dry run, all seven recipes): The draft said "confirm" for `nexus.slowbuffer` on a destructured `require`: it is REVIEW (destructured-require) and left unchanged. Resolved.

---

## 1. Findings NEXUS SHOULD report (`nexus detect`)

Paths are relative to this folder. Line numbers refer to the files as committed.

| File | Line | Rule | Severity | What is on that line (description, not code) |
|---|---|---|---|---|
| src/crypto-util.js | 8 | NX-R001 | must-fix | `createCipher` via a `crypto` namespace binding |
| src/crypto-util.js | 13 | NX-R001 | must-fix | `createDecipher` via the same binding |
| src/server.js | 7 | NX-R004 | requires-testing | destructured `SlowBuffer` from `require('buffer')` (binding line only; the `new SlowBuffer` use on line 24 is not reported) |
| src/server.js | 10 | NX-R003 | requires-testing | `url.parse` |
| src/server.js | 11 | NX-R007 | verify | `util._extend` |
| src/server.js | 12 | NX-R009 | verify | `util.isArray` |
| src/server.js | 13 | NX-R008 | verify | `util.log` |
| src/server.js | 16 | NX-R011 | verify | property named `_headers` read from `res` |
| src/server.js | 20 | NX-R002 | must-fix | `tls.createSecurePair` |
| src/fsutil.js | 6 | NX-R005 | recommended | `fs.F_OK` |
| src/fsutil.js | 18 | NX-R006 | must-fix | `process.assert` (undeclared global `process`) |

Machine-readable form (for a future test):

```text
file,line,ruleId
src/crypto-util.js,8,NX-R001
src/crypto-util.js,13,NX-R001
src/server.js,7,NX-R004
src/server.js,10,NX-R003
src/server.js,11,NX-R007
src/server.js,12,NX-R009
src/server.js,13,NX-R008
src/server.js,16,NX-R011
src/server.js,20,NX-R002
src/fsutil.js,6,NX-R005
src/fsutil.js,18,NX-R006
```

Expected `countsBySeverity`: must-fix 4, requires-testing 2, verify 4, recommended 1 (total 11). Expected `errors`: none. Expected NX-R010: none (no import assertions in this fixture).

## 2. Items present in the code that NO current rule covers

| Item | Where | Why NEXUS says nothing | Knowledge-base link | Likely lane |
|---|---|---|---|---|
| `new Buffer(n)` and `new Buffer(str, enc)` | src/crypto-util.js:18, 19 | No rule for the deprecated Buffer constructor. Whether and when it is removed is **confirm** (not in `knowledge-base.json`) | none | manual / new rule after confirming |
| `res.writeHeader(...)` | src/server.js:15 | No rule. Removal is recorded for Node 26 only, so it does not block Node 24 | KB-031 (introduced 26) | manual, only if target is 26 |
| `fs.rmdir(dir, { recursive: true }, cb)` | src/fsutil.js:10 | Needs argument inspection. Runtime-deprecated since 16; behaviour on 24 is **confirm** | KB-023 | manual, test on target |
| `process.binding('constants')` | src/fsutil.js:14 | No rule for `process.binding`. Its status on 24 is **confirm** (not in knowledge base) | none | manual, find the supported API |
| Promise rejected and never handled | src/jobs.js:5 to 11 | Runtime behaviour, not an API name | KB-021 (unhandled rejections throw by default since 15) | test (process-level handling) |
| `http.get` with the default global agent | src/server.js:28 | Behaviour change, not an API name | KB-001 (keep-alive default, 19) | test partner calls, set agent explicitly |
| `new SlowBuffer(size)` use | src/server.js:24 | Rule NX-R004 reports the import or destructure line, not the constructor call | KB-012 | recipe `nexus.slowbuffer` (dry run to **confirm** it handles a destructured require) |
| npm 6 lockfile format | package-lock.json (`lockfileVersion` 1) | `deps` reads lockfiles but no rule flags the format | KB-022 | lockfile review (check item) |
| OpenSSL 3 key-size limits | none in repo on purpose | No key or certificate files are included, because even fake PEM files trip secret scanners. A later corpus may generate throwaway keys at test time | KB-024, KB-010 | `nexus certs` on real services |
| glibc of the base image | Dockerfile (`node:14-alpine`) | Scan reports the image tag only; glibc is a host fact | KB-016 | host review |

## 3. Recipes that should apply on a dry run (UNVERIFIED, run `nexus run <dir> --recipe <id>` without `--write`)

| Recipe | Expected target | Note |
|---|---|---|
| `nexus.util-extend` | src/server.js:11 | two arguments, second is an object literal |
| `nexus.util-is-array` | src/server.js:12 | `util.isArray(x)` |
| `nexus.fs-access-constants` | src/fsutil.js:6 | `fs.F_OK` |
| `nexus.slowbuffer` | src/server.js:24 | **confirm**: description names imports from `node:buffer`; a destructured `require` may be skipped |
| `nexus.import-assertions-to-attributes` | none | no assertions here |

## 4. Scan expectations (`nexus scan`)

- Declared Node majors: 14 from `engines.node`, `.nvmrc`, `Dockerfile` (`node:14-alpine`) and the CI matrix (`14.x`).
- Package manager npm (lockfile present). `moduleType` null (no `type` field). No process manager files.
- Expected warnings: none. If the scanner emits any, record them in the golden file.

## 5. Baseline behaviour (reference only)

`npm test` runs `test/smoke.js`, an encrypt/decrypt round trip through `crypto.createCipher`. It should pass on Node 14 and is expected to fail on Node 22 and 24 because `createCipher` was removed in 22 (KB-007). The failure is the point of the fixture.
