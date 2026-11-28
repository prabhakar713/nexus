# service-node16: expected NEXUS results (DRAFT)

Status: **derived by reading** `nexus/src/detect/rules.ts` and `nexus/src/detect/index.ts`. **Not run**. Verify with `nexus detect <this dir>` before using as a golden test. Compare findings as a set.

Synthetic fixture. Only fake value: `synthetic-passphrase-not-real`.

## 0. Reconciled with the engine (T31, 2026-11-28)

The draft below (sections 1 to 5, kept as history) was derived by reading `rules.ts`. In T31 it was run: `nexus detect`, `nexus run` (dry run) and `npm test` on Node 24.22.3. `test/fixtures-services.test.ts` reads ONLY the `csv`, `csv-unproven` and `csv-recipes` blocks and the "Reconciled countsBySeverity" line of this section and compares them with what NEXUS prints, as sets. Every difference from the draft was checked against the fixture source and judged to be the engine being right (a rule added after the draft, or a corrected severity); none was adjusted to make the test pass.

```csv
file,line,ruleId
Dockerfile,1,NX-R047
src/crypto-util.js,8,NX-R001
src/crypto-util.js,13,NX-R001
src/fsutil.js,6,NX-R005
src/fsutil.js,10,NX-R014
src/fsutil.js,14,NX-R013
src/fsutil.js,18,NX-R012
src/legacy.js,5,NX-R009
src/legacy.js,8,NX-R003
src/legacy.js,9,NX-R007
src/legacy.js,10,NX-R009
src/legacy.js,11,NX-R016
src/slow.js,3,NX-R004
```
Reconciled countsBySeverity: must-fix 3, requires-testing 5, verify 4, recommended 1 (total 13).
```csv-unproven
file,line,reason

```
```csv-recipes
file,line,recipe,confidence,reason
src/fsutil.js,6,nexus.fs-access-constants,SAFE,namespace-binding
src/legacy.js,5,nexus.util-is-array,REVIEW,destructured-require
src/legacy.js,9,nexus.util-extend,REVIEW,unsupported-arguments
src/legacy.js,10,nexus.util-is-array,SAFE,namespace-binding
src/legacy.js,11,nexus.util-is-typeof,SAFE,namespace-binding
src/slow.js,6,nexus.slowbuffer,REVIEW,indirect-binding
src/fsutil.js,18,nexus.buffer-ctor-literal,REVIEW,argument-type-unknown
src/legacy.js,8,nexus.url-parse,REVIEW,url-parse-review: url.parse() is deprecated (DEP0169); migrate to new URL(input[, base]) after verifying relative/query semantics.
```

Differences from the draft (the engine is right in each case):

| Where | Rule | Change | Why |
|---|---|---|---|
| Dockerfile:1 | NX-R047 | added | New config rule NX-R047 (T27): the Dockerfile base image is an alpine variant (musl libc). The draft predates config rules. Correct: the Dockerfile says `FROM node:<major>-alpine`. |
| src/fsutil.js:10 | NX-R014 | added | `fs.rmdir` with `recursive` (T21). Listed as "no rule" in the draft. |
| src/fsutil.js:14 | NX-R013 | added | `process.binding('fs')` (T21), verify/REVIEW. |
| src/fsutil.js:18 | NX-R012 | added | `new Buffer(...)` is reported by NX-R012 (added in T21, after the draft was written). Correct: the draft itself lists these lines as "no rule". |
| src/legacy.js:11 | NX-R016 | rule NX-R009 verify -> NX-R016 must-fix | `util.isBoolean` was removed in Node 23 (DEP0045 to DEP0058). NX-R009 now names `util.isArray` only (T27); NX-R016 covers the removed util.isXxx helpers. The recipe `nexus.util-is-typeof` rewrites this call (see section 0 recipes). |

Recipes (dry run, all seven recipes): The draft said "confirm" for `src/slow.js:6` (`const X = require('buffer').SlowBuffer`): REVIEW (indirect-binding), left unchanged. `src/legacy.js:11` is rewritten by the new recipe `nexus.util-is-typeof` (T28).

---

## 1. Findings NEXUS SHOULD report

| File | Line | Rule | Severity | Note |
|---|---|---|---|---|
| src/crypto-util.js | 8 | NX-R001 | must-fix | `crypto.createCipher` |
| src/crypto-util.js | 13 | NX-R001 | must-fix | `crypto.createDecipher` |
| src/legacy.js | 5 | NX-R009 | verify | destructured `isArray` from `require('util')` (binding line; the bare call on line 10 is not reported) |
| src/legacy.js | 8 | NX-R003 | requires-testing | `url.parse` |
| src/legacy.js | 9 | NX-R007 | verify | `util._extend` with a non-literal second argument (detect reports it; the recipe will not rewrite it) |
| src/legacy.js | 10 | NX-R009 | verify | `util.isArray` (once; the bare `isArray(...)` call on the same line is not a second finding) |
| src/legacy.js | 11 | NX-R009 | verify | `util.isBoolean` |
| src/slow.js | 3 | NX-R004 | requires-testing | `require('buffer').SlowBuffer` (the `new SlowBuffer` use on line 6 is not reported) |
| src/fsutil.js | 6 | NX-R005 | recommended | `fs.W_OK` |

```text
file,line,ruleId
src/crypto-util.js,8,NX-R001
src/crypto-util.js,13,NX-R001
src/legacy.js,5,NX-R009
src/legacy.js,8,NX-R003
src/legacy.js,9,NX-R007
src/legacy.js,10,NX-R009
src/legacy.js,11,NX-R009
src/slow.js,3,NX-R004
src/fsutil.js,6,NX-R005
```

Expected `countsBySeverity`: must-fix 2, requires-testing 2, verify 4, recommended 1 (total 9). `errors`: none. `src/loader.mjs` should produce no findings.

## 2. Items NOT covered by any current rule

| Item | Where | Why not covered | KB link | Likely lane |
|---|---|---|---|---|
| `fs.rmdir(dir, { recursive: true }, cb)` | src/fsutil.js:10 | Needs argument inspection | KB-023 (runtime-deprecated since 16) | manual; behaviour on 24 is **confirm** |
| `process.binding('fs')` | src/fsutil.js:14 | No rule; status on 24 **confirm** | none | manual |
| `new Buffer(n)` | src/fsutil.js:18 | No rule; **confirm** removal status | none | manual / new rule |
| `new SlowBuffer(size)` use | src/slow.js:6 | Rule reports the require line only | KB-012 | recipe `nexus.slowbuffer` (dry run to confirm it handles `const X = require('buffer').SlowBuffer`) |
| ES module loading a CommonJS file via `createRequire` | src/loader.mjs | Module-system interplay, not an API name | KB-008 (require of ESM, second-hand) | test startup, check item |
| OpenSSL 3.0 tighter algorithms and key sizes | no key files on purpose | Fixture ships no key material | KB-024, KB-010 | `nexus certs` on real services; check item for services coming from 16 |
| npm 8 lockfile (`lockfileVersion` 2) | package-lock.json | No rule | KB-022 | lockfile review |
| Default HTTP agent keep-alive, fetch, others | none in code | Not exercised in this fixture | KB-001, KB-025, KB-026 | behaviour tests |
| glibc of `node:16-alpine` base | Dockerfile | Host fact | KB-016 | host review |

## 3. Recipes expected on a dry run (UNVERIFIED)

| Recipe | Target | Note |
|---|---|---|
| `nexus.util-is-array` | src/legacy.js:10 | `util.isArray(x)` only. Line 5 (destructured) is not rewritten, per the recipe description |
| `nexus.util-extend` | none | second argument is not an object literal, so left for manual review (NX-R007) |
| `nexus.fs-access-constants` | src/fsutil.js:6 | `fs.W_OK` |
| `nexus.slowbuffer` | src/slow.js:6 | **confirm** shape support |

## 4. Scan expectations

Declared major 16 in `engines.node`, `.nvmrc`, `Dockerfile` and CI matrix. npm, lockfile present, `moduleType` null. Mixed `.js` (CommonJS) and `.mjs`.

## 5. Baseline behaviour (reference only)

`npm test` is a `createCipher` round trip: passes on Node 16, expected to fail on 22 and 24.
