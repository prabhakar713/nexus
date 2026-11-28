# Case corrections

A hand-written case may be wrong. When the engine, an experiment or an official Node.js page proves a case wrong, the expectation is changed in this copy
(test/catalogue/cases) and the reason is recorded here. Never silent. (The original files are research/capability-design/recipes/cases.)

## T34

### nexus.dns-lookup-numeric-family.json, case "'IPv4' string stays REVIEW ..."

- Was: kind `unchanged` with an expected `REVIEW` site for `dns.lookup(h, { family: 'IPv4' }, cb)`.
- Now: kind `unchanged`, no expected site (the recipe neither rewrites nor reports it).
- Why: the case's own title says the string is accepted on Node 16 through 24 (experiment e6: `dns.family.IPv4` is `ok` on v16.20.2, v18.20.8, v20.20.2, v22.23.5 and v24.22.3),
  and https://nodejs.org/api/dns.html documents `family` as 4, 6 or 0 with "IPv4" and "IPv6" kept as backward-compatible aliases. A valid value is not a finding, so a REVIEW
  site would only be noise. Only digit strings other than "4"/"6" ("0", "04", " 4") are REVIEW (see test/t34-recipes.test.ts).

## T35

A catalogue case may be wrong. Each entry below changes the expectation of ONE case in the COPY of the corpus; the case file in `test/catalogue/cases` is left as imported and the change is applied as an override in `test/t35-existing-cases.test.ts` (the `overrides` argument of `runCaseFile`). Evidence is either Node's own source printed with the project's Node 16.20.2 / 24.22.3 binaries or an experiment run with `node`.

| id | case file | case name | change | why / evidence |
|---|---|---|---|---|
| CC-1 | nexus.util-is-object | isPrimitive | expected output becomes `x === null \|\| (typeof x !== 'object' && typeof x !== 'function')` (and the negated form in parentheses) instead of `Object(x) !== x` | That is the body of Node's own `util.isPrimitive` (printed with `node` 16.20.2: `return arg === null \|\| (typeof arg !== 'object' && typeof arg !== 'function');`), EVIDENCE.md finding 4 says to prefer it, and the existing test `test/util-is-typeof.test.ts` already asserts it. Experiment: 24 values (primitives, boxed values, null-prototype object, functions, symbols, bigint) give the same result for the real function, for Node's form and for `Object(x) !== x`, so the case form is also equal, but it reads the global `Object`. |
| CC-2 | nexus.util-is-object | Object shadowed: isPrimitive stays REVIEW | becomes a rewrite (1 SAFE site, no REVIEW site) | The case assumed the replacement is `Object(x) !== x`. With Node's own form (CC-1) the replacement does not mention `Object`, so a file-local `Object` cannot change it. A REVIEW here would be a false alarm. |
| CC-3 | nexus.util-is-typeof | two arguments stay REVIEW | expected reason `unsupported-arguments` instead of `unexpected-arguments` | Only the machine reason spelling differs. `unsupported-arguments` is the reason the engine, its tests and its reports already use for a wrong argument count; the confidence (REVIEW) and the unchanged text are as the case says. |
| CC-4 | nexus.slowbuffer | basic | becomes `review`: text unchanged, one REVIEW site with reason `destructured-require` | The case expects `const { SlowBuffer } = require('buffer'); new SlowBuffer(8)` to be rewritten. A destructured require is REVIEW in every recipe of the util/buffer family (util-is-array, util-is-buffer, util-is-typeof, util-extend, slowbuffer): the binding can be a `let`/`var` that is reassigned, which one file read does not rule out here. This is a registry-wide safety policy, not a Node fact; no experiment can prove the case right or wrong. Reversing it is a policy decision for the integrator (the rewrite itself would be equal: `Buffer.allocUnsafeSlow(n)`). |

## Catalogue deviations that are not case corrections

- `nexus.add-new-to-node-classes`: the catalogue table lists `repl.Recoverable` among the classes. Executed on Node 24.22.3: `repl.Recoverable('x')` returns `undefined` (`instanceof` false) while `new repl.Recoverable('x')` returns an instance, so adding `new` changes the result. The recipe reports it as REVIEW (`no-new-guard-not-equivalent`) and never rewrites it. `zlib.Zlib` (also named in the prototype table) is not exported by `node:zlib` (executed), so it is not listed. No case file of the corpus contains either name.

## Engine changes the case files exposed (not case corrections)

- `nexus.util-is-typeof` (cases "isNull / isUndefined with call and member operands" in nexus.util-is-nullish and "argument that needs parentheses under typeof" in nexus.util-is-typeof): an operand that binds looser than the replacement (`a || b`, `a ? b : c`, an arrow, `x as T`) is now wrapped in parentheses and rewritten; it was REVIEW `operand-needs-parentheses`. Evidence: 40 before/after pairs on Node 16.20.2 (executed) and the catalogue's 63-pair differential. The duplicating forms (isObject, isPrimitive, isNullOrUndefined) still accept only a bare identifier or `this`. One old test changed (see HANDOFF).
- util family import cleanup (case "ESM named import: import specifiers are removed when all uses were rewritten"): two removed specifiers of one declaration produced overlapping edits ("edit ranges overlap") and the whole declaration was never removed. Fixed in `src/recipes/t35-import-cleanup.ts`, used by `src/recipes/util-family.ts`.

# T38 (detect cases)

# Case corrections (DETECT case files, T38)

The DETECT case files in `test/catalogue/cases/nexus.detect.*.json` were hand-written and never run before T38 ("hand-written-not-executed" in each file). This file records every place where the engine, an official Node.js page or an executed experiment showed a case expectation to be wrong or incomplete. Nothing here weakens a safety rule. Only one case file was edited (CC-1); the others are recorded and handled in the tests (`test/t38-corpus.test.ts`, `test/t38-existing-cases.test.ts`).

## CC-1. `nexus.detect.exit-and-multipleresolves`, case "string exit code": the input was valid code (EDITED)

- Was: input `process.exit('1');`, expected one REVIEW site.
- Now: case renamed "non-integer string exit code", input `process.exit('abc');`, same expectation; a second lookalike "integer string" (`process.exit('1');`) added.
- Why: the official text of DEP0164 says "Values other than `undefined`, `null`, integer numbers, and integer strings (e.g., `'1'`) are deprecated as value for the `code` parameter in `process.exit()`". `'1'` is an integer string and is accepted. NX-R037 (T27) already says so in its limitations ("Integer strings are still accepted") and `test/detect-rules-t27.test.ts` asserts that `process.exit('2')` is not reported. The case contradicted an official page and an existing rule.
- Evidence: DEP0164 entry of the official deprecations page, copied in `research/capability-design/_work/deprecations.json`; `src/detect/rules.ts` NX-R037.

## CC-2. Every EXISTS detect case labelled REVIEW: the engine's confidence is the binding proof (NOT EDITED)

- The 15 EXISTS cases answered by detect rules each expect one site with confidence "REVIEW". The engine reports 6 of them at REVIEW (NX-R013, NX-R019, NX-R027, NX-R037, NX-R042, NX-R060) and 9 at SAFE (NX-R002, NX-R008, NX-R015, NX-R020, NX-R022, NX-R024, NX-R035, NX-R036, NX-R048): the receiver is proven to be the Node.js module, so the finding is SAFE in the sense of `weaker(binding, rule.confidence)` in `src/detect/index.ts`.
- Why this is not a defect: a detect rule has no rewrite. "SAFE" on a finding means the site is proven to be the Node.js API, not that anything is edited; nothing is edited either way. The case label "REVIEW" means "reported, left alone".
- Test handling: `test/t38-existing-cases.test.ts` lists the exact confidence per rule, and asserts it is SAFE or REVIEW and never UNPROVEN.
- The case `reason` fields (for example `native-addon-unproven-for-24`, `default-agent`) are labels for a person and are not a field of a finding; they are not compared.

## CC-3. `nexus.detect.ci-and-runtime-selectors` and `nexus.detect.native-addons-and-deps`: answered by the project scanner, not a detect rule (NOT EDITED)

- The cases expect an UNPROVEN site (`runtime-selector-not-rewritten`, `native-addon-unproven-for-24`). No detect rule exists for them and none was added: `scanProject` already lists a Jenkinsfile `tools { nodejs 'NodeJS-18' }` under `ci` (kind `jenkins`, versions `["NodeJS-18"]`) and `node-sass` under `nativeHints` (a lead, not proof), and the file is never rewritten.
- Executed during T38 on the built engine: Jenkinsfile with the selector gives `ci: [{kind: jenkins, versions: ['NodeJS-18']}]`; the lookalike gives `versions: []`; `package.json` with `node-sass` gives `nativeHints: ['node-sass']`; with `sass` gives none.
- Test handling: `test/t38-existing-cases.test.ts` (scanner section) and `test/t38-corpus.test.ts`.

## CC-4. `nexus.detect.fs-exists-and-misc` and `nexus.detect.tls-options`: the engine had a gap (RULE ADDED, case not edited)

- "buffer slice" (`Buffer.from(...)` then `.slice(1)`) and "secureProtocol" (`https.request({ secureProtocol: 'TLSv1_method' })`) were not reported before T38: no rule read `Buffer#slice` (DEP0158, documentation-only deprecation) or the `secureProtocol` option.
- Fix: new rule NX-R060 (also covers `fs.exists`, DEP0034) and a supplement to NX-R042 in `src/detect/t38-checks.ts`. Lookalikes (Array#slice, a plain options object) stay clean.

## CC-5. Other rules also fire on a case input (NOT EDITED, correct)

- `nexus.detect.tls-options`: the case and its lookalike `https.request({ host: 'a', method: 'GET' })` both also trigger NX-R049 (T38), a request without an `agent` option. That is a true positive. The EXISTS test lists it explicitly and the corpus test compares only the answering rule.
- `nexus.detect.require-esm-handling`: the case also triggers NX-R041 (the existing `require()` of an ES module rule) next to NX-R057.
- `nexus.detect.npm-and-test-tooling`: the case has two packages below the thresholds (`webpack` 4, `ts-node` 8) and the engine reports one finding per package (two); the case lists one site. The test requires at least one.

## CC-6. The NEW case labels were checked against the engine and agree (NOT EDITED)

All 11 NEW case files produce a finding at the labelled confidence (UNPROVEN for NX-R049, NX-R050, NX-R051, NX-R052, NX-R055; REVIEW for NX-R053, NX-R054, NX-R056, NX-R057, NX-R058, NX-R059) and no finding for the lookalike from the answering rule.

