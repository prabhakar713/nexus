# service-node18: expected NEXUS results (DRAFT)

Status: **derived by reading** `nexus/src/detect/rules.ts` and `nexus/src/detect/index.ts`. **Not run**. Verify with `nexus detect <this dir>` before using as a golden test. Compare findings as a set.

Synthetic fixture. Only fake value: `synthetic-passphrase-not-real`.

## 0. Reconciled with the engine (T31, 2026-11-28)

The draft below (sections 1 to 5, kept as history) was derived by reading `rules.ts`. In T31 it was run: `nexus detect`, `nexus run` (dry run) and `npm test` on Node 24.22.3. `test/fixtures-services.test.ts` reads ONLY the `csv`, `csv-unproven` and `csv-recipes` blocks and the "Reconciled countsBySeverity" line of this section and compares them with what NEXUS prints, as sets. Every difference from the draft was checked against the fixture source and judged to be the engine being right (a rule added after the draft, or a corrected severity); none was adjusted to make the test pass.

```csv
file,line,ruleId
Dockerfile,1,NX-R047
src/config.mjs,2,NX-R010
src/config.mjs,7,NX-R010
src/crypto-util.js,4,NX-R001
src/crypto-util.js,4,NX-R001
src/fsutil.js,6,NX-R005
src/fsutil.js,10,NX-R013
src/fsutil.js,14,NX-R012
src/server.js,7,NX-R036
src/server.js,12,NX-R003
src/server.js,14,NX-R009
src/server.js,19,NX-R049
src/server.js,27,NX-R055
```
Reconciled countsBySeverity: must-fix 4, requires-testing 6, verify 2, recommended 1 (total 13).
```csv-unproven
file,line,reason

```
```csv-recipes
file,line,recipe,confidence,reason
src/config.mjs,2,nexus.import-assertions-to-attributes,SAFE,static-import-assert
src/config.mjs,7,nexus.import-assertions-to-attributes,SAFE,dynamic-import-assert
src/fsutil.js,6,nexus.fs-access-constants,SAFE,namespace-binding
src/server.js,14,nexus.util-is-array,SAFE,namespace-binding
src/fsutil.js,14,nexus.buffer-ctor-literal,REVIEW,argument-type-unknown
src/server.js,12,nexus.url-parse,REVIEW,url-parse-review: url.parse() is deprecated (DEP0169); migrate to new URL(input[, base]) after verifying relative/query semantics.
```

Differences from the draft (the engine is right in each case):

| Where | Rule | Change | Why |
|---|---|---|---|
| Dockerfile:1 | NX-R047 | added | New config rule NX-R047 (T27): the Dockerfile base image is an alpine variant (musl libc). The draft predates config rules. Correct: the Dockerfile says `FROM node:<major>-alpine`. |
| src/fsutil.js:10 | NX-R013 | added | `process.binding('natives')` (T21), verify/REVIEW. |
| src/fsutil.js:14 | NX-R012 | added | `new Buffer(...)` is reported by NX-R012 (added in T21, after the draft was written). Correct: the draft itself lists these lines as "no rule". |
| src/server.js:7 | NX-R036 | added | `AsyncLocalStorage` (new rule in T27, KB entry for AsyncContextFrame in Node 24). The draft lists it as behaviour with no rule. One finding at the construction; the `run` calls on lines 9 and 13 are not reported. |
| src/server.js:19 | NX-R049 | added | A request made with the global agent (no agent option) is reported by NX-R049 (T38, after the draft was written), confidence UNPROVEN: the effect on a given upstream is not knowable statically. Correct: the call passes no agent. |
| src/server.js:27 | NX-R055 | added | `http.createServer` with no requestTimeout, headersTimeout or keepAliveTimeout anywhere in the file is reported by NX-R055 (T38, after the draft was written), confidence UNPROVEN. Correct: the file sets none. |

Recipes (dry run, all seven recipes): No change from the draft.

---

## 1. Findings NEXUS SHOULD report

| File | Line | Rule | Severity | Note |
|---|---|---|---|---|
| src/config.mjs | 2 | NX-R010 | must-fix | static `import ... assert { type: 'json' }` |
| src/config.mjs | 7 | NX-R010 | must-fix | dynamic `import(..., { assert: ... })` |
| src/crypto-util.js | 4 | NX-R001 | must-fix | destructured `createCipher` (binding element) |
| src/crypto-util.js | 4 | NX-R001 | must-fix | destructured `createDecipher` (second binding element on the same line, so two findings on line 4) |
| src/server.js | 12 | NX-R003 | requires-testing | `url.parse` |
| src/server.js | 14 | NX-R009 | verify | `util.isArray` |
| src/fsutil.js | 6 | NX-R005 | recommended | `fs.R_OK` |

```text
file,line,ruleId
src/config.mjs,2,NX-R010
src/config.mjs,7,NX-R010
src/crypto-util.js,4,NX-R001
src/crypto-util.js,4,NX-R001
src/server.js,12,NX-R003
src/server.js,14,NX-R009
src/fsutil.js,6,NX-R005
```

Expected `countsBySeverity`: must-fix 4, requires-testing 1, verify 1, recommended 1 (total 7). `errors`: none.

### Negative controls (MUST produce no finding)

| File | Line | Why it is a lookalike |
|---|---|---|
| src/fsutil.js | 18 | `local.isArray` is a property of a local object, not `util` |
| src/fsutil.js | 20 | `local.isArray(...)` and `fs.constants.R_OK` (the supported form) |

## 2. Items NOT covered by any current rule

| Item | Where | Why not covered | KB link | Likely lane |
|---|---|---|---|---|
| `process.binding('natives')` | src/fsutil.js:10 | No rule; status on 24 **confirm** | none | manual |
| `new Buffer(n)` | src/fsutil.js:14 | No rule; **confirm** | none | manual / new rule |
| `https.get` with the default global agent | src/server.js:19 | Behaviour, not an API name | KB-001 (keep-alive default since 19) | partner-call tests, set agent explicitly |
| `server.close()` during shutdown | src/server.js:30 | Behaviour | KB-002 (idle connections closed since 19) | graceful-shutdown test |
| `AsyncLocalStorage` for correlation IDs | src/server.js:7, 9, 13 | Behaviour | KB-011 (AsyncContextFrame in 24) | tracing and correlation test, APM agent support |
| global `fetch` | src/server.js:23 | Behaviour | KB-025, KB-026, KB-014 (undici 7 in 24) | fetch and stream tests |
| Calls to destructured `createCipher` / `createDecipher` | src/crypto-util.js:9, 14 | Rule reports binding lines only | KB-007 | security and domain-owner decision; old ciphertext cannot be read by naive replacement |
| npm lockfile v3 | package-lock.json | No rule | KB-015 (npm 11 ships with 24) | CI on both toolchains |
| glibc of `node:18-alpine` base | Dockerfile | Host fact | KB-016 | host review |

## 3. Recipes expected on a dry run (UNVERIFIED)

| Recipe | Target |
|---|---|
| `nexus.import-assertions-to-attributes` | src/config.mjs:2 and :7 |
| `nexus.util-is-array` | src/server.js:14 |
| `nexus.fs-access-constants` | src/fsutil.js:6 |

No recipe exists for `createCipher`; this is deliberate (KB-007).

## 4. Scan expectations

Declared major 18 in `engines.node`, `.nvmrc`, `Dockerfile`, CI matrix. npm with lockfile. `moduleType` null (CommonJS `.js` plus `.mjs`).

## 5. Baseline behaviour (reference only)

`npm test` (`test/smoke.mjs`) does a `createCipher` round trip: passes on Node 18, expected to fail on 22 and 24.
