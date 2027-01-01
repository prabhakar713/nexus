# Tasks (do them in order; one per commit)

Also DONE since T00: `nexus doctor`, large-file guard, BOM preservation, portable bundle (`npm run bundle`), packaging smoke test, doc-path test.

Status key: DONE, TODO, BLOCKED. Every task ends with `npm run verify` printing `VERIFY PASSED`. Follow `AGENTS.md`.
Write tests first. If a task says "confirm", confirm from an official Node.js page; if you cannot, make it detect-only and record it in `docs/OPEN-ITEMS.md`.

After T15, continue with `docs/ENTERPRISE-IMPROVEMENTS.md` in its wave order. Copy each item into this file as a task with acceptance checks before starting it. E06 (a unified diff from `nexus run --diff` and `--patch-out`) is already implemented. The rest of that backlog is not started.

## T00 DONE: Base (scanner, detect rules, knowledge base, recipe framework, util.isArray recipe, CLI, verify script)
Already built and verified; see `docs/VERIFICATION.md`.

## T01 DONE 2026-11-28: Audit log
Append-only JSON via appendFileSync; sensitive flag values are redacted; an unwritable path exits 2 before the command runs.
**Goal:** every CLI run leaves one append-only JSON line, so changes are traceable.
- Add `src/core/audit.ts`. Global option `--audit-log <path>` (also env `NEXUS_AUDIT_LOG`). Without either, no log is written.
- One JSON line per command: `ts` (ISO 8601), `user` (`os.userInfo().username`), `command`, `args`, `cwd`, `nodeVersion`, `exitCode`, `durationMs`, `summary` (counts only: files scanned, findings by severity, edits).
- Redact: any argument whose flag name contains `token`, `password`, `secret` or `key` has its value replaced by `[redacted]`.
- Never log file contents, source lines or environment variables.
- Implementation: use `fs.appendFileSync`. Then run `npm uninstall pino` unless you actually used it; record the choice in `docs/DECISIONS.md`.
- Tests: one line per command; appends rather than overwrites; redaction; no code in the log; an unwritable path gives `nexus: ...` on stderr and exit code 2 before any work is done.

## T02 DONE 2026-11-28: Config file and validation
One YAML file can describe a Node 14 service and a Node 22 service, both targeting 24; unsupported pairs stay valid with supportedUpgrade false.
**Goal:** describe many services in one file.
- Schema (zod, `src/core/config.ts`), YAML file `nexus.config.yaml`:
  ```yaml
  version: 1
  defaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }
  services:
    - { name: payments-api, path: ../payments-api, dependsOn: [shared-lib] }
    - { name: shared-lib, path: ../shared-lib }
  ```
- Command `nexus config validate <file>`: prints normalised JSON and exits 0, or prints a list of `{path, message}` and exits 2.
- Rules: `version` is 1; service names unique; every `dependsOn` exists; no dependency cycles; `to` greater than `from`; recipe ids exist in the registry; paths are relative to the config file.
- Export `orderServices(config)` returning a topological order (dependencies first), stable for ties by name.
- Tests: each rule fails with a clear message; ordering; cycle detection.

## T03 DONE 2026-11-28: Report and migration register
Stable MIG ids, file and line only, must-fix rows first, and stages that did not run are marked not run.
**Goal:** one evidence report per service.
- Command `nexus report <projectDir> --from 18 --to 24 --out <evidenceDir>`.
- Writes `report.json` and `report.md` into `<evidenceDir>`. Refuse if `<evidenceDir>` is inside `<projectDir>` (evidence stays outside the source tree).
- Content: scan result, plan, detect findings, and a `register` array: `id` (`MIG-001`, `MIG-002`, ... in a stable order by file, line, rule), `kbId` (from the rule's knowledge-base entry), `ruleId`, `severity`, `location` (`file:line`), `status` (`open`), `owner` (null), `evidence` (the location only).
- Add a section "Stages not run" listing build, tests, security scan and performance as `not run` (this command runs none of them).
- Tests: stable ids across runs; no source text anywhere in the output (seed a fixture with a fake secret and assert it is absent); refuses an evidence dir inside the project; markdown has a table of must-fix items first.

## T04 DONE 2026-11-28: Dependency analyser
Lockfile version 2 or 3 only; engines are reported as declared, not proven; a missing lockfile is never regenerated.
**Goal:** answer "which packages cannot run on the target Node?".
- Command `nexus deps <projectDir> --target 24`. Add dependency `semver` (runtime) and `@types/semver` (dev).
- Read `package-lock.json` (`lockfileVersion` 2 or 3, `packages` map). For version 1 or a missing lockfile, print a clear error and exit 2; never regenerate a lockfile.
- Report: counts of direct and transitive packages; packages whose `engines.node` range does not include `<target>.0.0`; packages with `hasInstallScript: true`; native hints from `NATIVE_HINTS`; packages declared `optional` or `peer`; `lockfileVersion`.
- Tests with small synthetic lockfiles for each category, including a range like `>=12 <20` (incompatible with 24) and `^18 || ^20 || >=22` (compatible).
- Note in the output that engines metadata is declared, not proven: a package can work on 24 with an old engines field, or fail with a new one.

## T05 DONE 2026-11-28: Certificate and key inventory
Reports key type, size and expiry only. Private keys and PKCS stores are named, not parsed.
**Goal:** find keys that Node 24's OpenSSL 3.5 security level 2 would reject (RSA, DSA or DH under 2048 bits, ECC under 224 bits).
- Command `nexus certs <projectDir>`. Find `*.pem`, `*.crt`, `*.cer`, `*.cert` (skip `node_modules`). Parse each `BEGIN CERTIFICATE` block with `node:crypto` `X509Certificate`. Report per certificate: `file`, `index`, `keyType`, `bits` (RSA modulus length or curve size), `validTo` (ISO), `weak` (true if below the limits above).
- Files containing `PRIVATE KEY`: report `file` and `kind: private-key-present` only. NEVER print or parse the key. Also list `*.p12`, `*.pfx`, `*.jks` as `cannot-inspect`.
- Output contains no PEM text and no subject names.
- Tests: generate certificates with the `openssl` command in the test setup; use `it.skipIf(!hasOpenssl)`. Cases: RSA 1024 (weak), RSA 2048 (ok), EC prime256v1 (ok), private key file (reported, not read), no PEM text in output.

## T06 DONE 2026-11-28: Recipe: import assertions to import attributes (Node 22)
`assert` becomes `with` for static import, export-from and dynamic import. Strings, comments and existing `with` stay.
- Recipe id `nexus.import-assertions-to-attributes`. `import d from './d.json' assert { type: 'json' }` becomes `with { type: 'json' }`. Same for `export ... from`, and for dynamic `import('./d.json', { assert: {...} })` where the property `assert` becomes `with`.
- Tests: static import, export-from, dynamic import, already using `with` (unchanged), the word assert inside a string or comment (unchanged), idempotent, formatting preserved. Risk `low`, `appliesTo` 22.
- Hint (verify it works before relying on it): in ts-morph, `ImportDeclaration.getAttributes()` returns the attributes node whose text starts with `assert`.

## T07 DONE 2026-11-28: Recipe: fs access constants
DEP0176: the getters are the same constants as fs.constants. Named imports and destructured requires are not rewritten.
- Recipe id `nexus.fs-access-constants`. `fs.F_OK`, `R_OK`, `W_OK`, `X_OK` become `fs.constants.F_OK` etc. Binding-aware for `fs`, `node:fs` default, namespace and require. Named imports of these constants must NOT be rewritten automatically (report only).
- Confirm on the Node.js deprecations page that these are deprecated and that `fs.constants.*` carry the same values. Otherwise make it detect-only.
- Tests per the recipe rules (local `fs` object is untouched).

## T08 DONE 2026-11-28: Recipe: util._extend to Object.assign (conservative)
Only a two-argument call whose second argument is an object literal. DEP0060 does not claim equivalence for other shapes.
- Recipe id `nexus.util-extend`. Rewrite ONLY when the call has exactly two arguments and the second is an object literal: `util._extend(a, { x: 1 })` becomes `Object.assign(a, { x: 1 })`. Everything else stays for manual review (rule NX-R007 reports it).
- Reason: with a non-object second argument the two functions can behave differently (for example a string). Confirm the semantics from official docs and write the confirmed reason into the recipe description.
- Tests: includes a negative test for a variable second argument and for a local `util`.

## T09 DONE 2026-11-28: Recipe: SlowBuffer (only if confirmed)
DEP0030 confirms Buffer.allocUnsafeSlow. A file that declares its own Buffer is skipped.
- Recipe id `nexus.slowbuffer`. `new SlowBuffer(n)` or `SlowBuffer(n)` from `buffer` becomes `Buffer.allocUnsafeSlow(n)`. Skip any file that declares its own `Buffer`. Remove the now-unused import specifier.
- Confirm replacement semantics on the official deprecations page. If not confirmed, do not implement; mark BLOCKED here and keep rule NX-R004.

## T10 DONE 2026-11-28: Git workflow
`--branch` and `--commit` require `--write`, never push, and refuse a dirty tree, an existing branch, or a missing git identity.
- Extend `nexus run` with `--branch <name>` and `--commit`. With `--write --branch nexus/migrate-node-24 --commit`: require a clean tree; create the branch (refuse if it exists); apply recipes; commit only the changed files with message `nexus: <recipe ids>`; never push; leave the original branch untouched.
- Refuse `--branch` or `--commit` without `--write`. Fail clearly if git has no user identity configured.
- Tests with `makeRepo`: branch created; commit contains exactly the changed files; original branch unchanged; refuses existing branch; refuses dirty tree; no commit when nothing changed.

## T11 DONE 2026-11-28: Validation on the target runtime
Without `--execute` every stage is not run. Docker uses a temporary copy. Logs do not echo secret-like environment values.
**Goal:** run the service's own install, lint, test and build on the target Node version, and report honestly.
- Command `nexus validate <projectDir> --node 24 [--provider docker|path|none] [--node-bin <path>] [--execute]`. Without `--execute` it prints the plan and runs nothing.
- Stages in order: install (`npm ci --ignore-scripts` by default; `--allow-scripts` to run install scripts), lint, test, build. A stage that needs a script that does not exist in `package.json` is `not-run` with reason `script not defined`.
- Result per stage: `{stage, status: passed|failed|not-run, reason?, exitCode?, durationMs, logFile?}`. Logs go to an evidence directory outside the project and must not echo environment variables.
- Providers: `docker` runs `docker run --rm` with the official `node:<major>` image against a temporary COPY of the project (never mount the real repository read-write); `path` uses `--node-bin`; `none` marks every stage `not-run` with reason `no runtime provider available`. A missing provider is never reported as passed.
- Tests use a fake provider. Docker integration test is `it.skipIf(!hasDocker)`.
- Warning in the docs and in `--help`: running a service's scripts runs its code. Do this only in a sandbox with synthetic data.

## T12 DONE 2026-11-28: Multi-service orchestrator
Dependencies run first. One failure does not stop the others, and a dependent of a failed or skipped service is skipped.
- Command `nexus migrate-all --config nexus.config.yaml --out <evidenceDir> [--write] [--concurrency 2]`. Uses T02 ordering, and for each service runs scan, detect, recipes (dry run unless `--write`) and writes the T03 report to `<evidenceDir>/<service>/`.
- One failing service does not stop the others. A service whose dependency failed is `skipped` with the reason. Writes `summary.json` and `summary.md`.
- Tests with fake service directories: ordering, failure isolation, skipped dependents, concurrency limit respected.

## T13 DONE 2026-11-28: Minimal SBOM
CycloneDX 1.5 from the lockfile, with scoped purl encoding. It is an inventory, not the bank's SCA tool.
- Command `nexus sbom <projectDir> --out <file>`: CycloneDX 1.5 JSON built from `package-lock.json` (`bomFormat`, `specVersion`, `components` with `name`, `version`, `purl` as `pkg:npm/...`, `hashes` from `integrity`). State clearly in the output metadata and docs that this is a minimal inventory and not a replacement for the bank's approved SCA tooling (OPEN-ITEMS 8).
- Tests: required fields present; scoped package purl encoding (`@scope/name` becomes `%40scope/name`); deterministic order.

## T14 BLOCKED until a Windows machine or CI runner is available: Cross-platform and Node 24 runs
macOS arm64 with Node v24.22.3 was run locally on 2026-11-28. Windows PowerShell was not, so this task stays blocked.
- Run `npm run verify` on Windows PowerShell and on Node 24 (CI workflow `.github/workflows/ci.yml` already defines the matrix). Fix path and line-ending issues. Record real results in `docs/VERIFICATION.md`. Until then Windows stays "not run".

## T15 DONE 2026-11-28: Knowledge-base completion
Official pages supplied for 15 through 18, 21, 25, 26 and the deprecations page were recorded as verified. KB-003, KB-004, KB-005 and KB-008 stayed second-hand at that time (T26 later verified them, D24). NX-R009 was not promoted to must-fix.
- Read the official changelogs for Node 21, 25 and 26 and `nodejs.org/api/deprecations.html`. Add entries with `evidence: verified`, update `researchedMajors`, promote or correct `second-hand` entries (OPEN-ITEMS 6, 7, 9). Do not add entries from memory.

## T16 DONE 2026-11-28: Confidence labels, verdict and coverage
Labels SAFE, REVIEW and UNPROVEN on every detect finding and every recipe site. Recipes write only SAFE sites.
- Acceptance: each finding and each recipe site has a confidence. Recipes write only SAFE sites; REVIEW and UNPROVEN are reported (file and line) and left unchanged. The detect report has `verdict` (CLEAN, FINDINGS or INCONCLUSIVE) and `coverage` (resolved over all candidate sites, counts by confidence). CLEAN is never reported when any UNPROVEN candidate exists or any file errored or was skipped. Confidence is carried into the report register and its markdown.
- Tests (`test/confidence.test.ts`, `test/recipes-confidence.test.ts`): shadowed lookalike, dynamic require, computed property, spread, unresolved import, skipped large file gives INCONCLUSIVE; recipes leave REVIEW sites byte-for-byte unchanged; overlapping edits from two recipes downgrade the later one to REVIEW.

## T17 DONE 2026-11-28: `nexus plan --project <dir>`
Reads the project's own Node version and builds rungs to 24; fails closed.
- Acceptance: reads engines.node, .nvmrc, .node-version, .tool-versions, Dockerfile `FROM`, docker-compose images and CI versions (reusing scanner output). Semver resolves ranges; a plain range uses its lowest allowed major; anything unusual is `ambiguous`. Output: rungs from the current major to 24, the KB entries, and the detect rules whose `sinceMajor` is on the path. Statuses `unknown`, `ambiguous`, `unsupported` (below 14 or above 24) and `already-target`. Exit codes are documented in `docs/SPEC.md` (0 for ok and already-target, 2 otherwise).
- Library function `planProject` in `src/commands/project-plan.ts`. Tests (`test/project-plan.test.ts`): 14, 16, 18, 20, 22, `>=16`, `^18 || ^20`, `lts/*` (ambiguous), missing (unknown), plus unsupported, already-target and disagreeing sources.

## T18 DONE 2026-11-28: Plan, then apply
`nexus run --plan-out`, `nexus apply`, `nexus run --check`.
- Acceptance: the plan has NO source text; per file: edited line ranges, recipe id, confidence, sha256 before and after; plus git HEAD and a hash of the recipe set (ids and NEXUS version). `apply` refuses unless HEAD, a clean tree and every before-hash match, recomputes the edit set and refuses if it differs, then writes. `run --check` writes nothing and exits 1 if edits would be made.
- Tests (`test/plan-apply.test.ts`): HEAD mismatch, changed file, tampered plan, recipe set changed, success path, and a plan with no source text (a fake secret is seeded in the source).

## T19 DONE 2026-11-28: Post-edit verification and rollback
Edits are range-bounded and verified after the write.
- Acceptance: after each rewrite verify (a) bytes outside the edited ranges are identical, (b) the file re-parses with no new syntax diagnostic, (c) the write was atomic (temporary file and rename). On any failure every file written in the run is restored and the exit code is 2.
- Tests (`test/post-edit.test.ts`): a deliberately broken recipe proves rollback; CRLF, a byte-order mark and tabs outside the edit are byte-identical; a file that changes between analysis and write is detected.

## T20 DONE 2026-11-28: Exit-code and status contract
One contract for every command; `--quiet` never hides an error.
- Acceptance: 0 success; 1 findings at or above `--fail-on`, or `--check` would change files; 2 usage or runtime error, refused write, or any per-file error. `--quiet` suppresses the banner and informational notes only. Every file-processing command reports per-file status (`ok`, `skipped`, `error`) in JSON. Violating commands fixed: `report` and `certs` and `scan` now exit 2 on a per-file error, `migrate-all` exits 2 when a service failed, a service whose recipe run or detect had a per-file error is now failed.
- Tests: `test/exit-codes.test.ts`.

## T21 DONE 2026-11-28: Detect-only rules confirmed on official pages
NX-R012 Buffer constructor (DEP0005), NX-R013 process.binding (DEP0111), NX-R014 fs.rmdir recursive (DEP0147), NX-R015 spawn and execFile with args and shell (DEP0190).
- Acceptance: each rule carries `confidence` and `limitations` and has a matching verified KB entry (KB-032 to KB-035, and KB-023 now names NX-R014). No rewrite exists for any of them. Fixture counts stay at 2 must-fix and 5 findings (none of the new rules fires on the fixture). Items that could not be confirmed are in `docs/OPEN-ITEMS.md` (12, 13).
- Tests: `test/detect-rules-t21.test.ts`.

## T22 DONE 2026-11-28: Non-code surfaces
`.tool-versions`, docker-compose images, `@types/node` against the target, engines.node class; suggestions are text only.
- Acceptance: the scan lists them; propose-only patches appear as `suggestions` text and no file is edited; the documentation says plainly that Kubernetes, Helm, Terraform, CloudFormation, Azure DevOps, Bamboo and TeamCity are NOT scanned (`notScanned`, `docs/OPEN-ITEMS.md` item 14).
- Tests: `test/scanner-t22.test.ts`.

## T23 DONE 2026-11-28: Lockfile version 1, read-only
`nexus deps` and `nexus sbom` read `lockfileVersion` 1.
- Acceptance: only what a version 1 file holds is reported; `partial: true` and a `missing` list; a lockfile is never written. A missing lockfile, invalid JSON or an unknown version still exits 2. The reason is in `docs/DECISIONS.md` D18.
- Tests: synthetic version 1 files in `test/deps.test.ts` and `test/sbom.test.ts`. Two old tests that expected version 1 to be refused were replaced; see the note in each test.

## T24 DONE 2026-11-28: Sandbox test and shared recipe harness
- Acceptance: a CI-enforced static test (`test/sandbox.test.ts`) proves every module under `src/recipes` and `src/detect`, and everything they import from this repository, imports no write-capable fs API, no network module, no child process and no fetch, and that recipes are pure functions of source text (no file system at all, no clock, no random, no environment). A shared helper (`test/recipe-harness.ts`) runs any recipe with automatic idempotency, no-edit-outside-reported-lines, byte-identity, re-parse, determinism and shadowed-lookalike checks. The five existing recipe test files run through it and keep every assertion.
- Tests: `test/sandbox.test.ts`, `test/recipe-harness.test.ts`.

## T25 DONE 2026-11-28: Snippet-free tables and studies
- Acceptance: `nexus report ... --format jsonl|csv` writes `findings.jsonl` or `findings.csv` with the fixed columns `id, kbId, ruleId, severity, confidence, file, line, status` (default format unchanged). `nexus study <evidenceRoot>` aggregates counts by rule, severity and confidence across the services in a folder. A seeded fake secret is absent from every output.
- Tests: `test/tables.test.ts`.

## Phase 2b: research integrated (T26 to T31, 2026-11-28)
Inputs: the read-only folders under `research/`. Every task below was built with its tests, and the whole suite and `npm run verify` were run at the end (`docs/VERIFICATION.md` has the exact results). Nothing was committed, pushed or deployed.

## T26 DONE 2026-11-28: Knowledge-base merge
- Acceptance: `data/knowledge-base.json` holds 104 entries, KB-001 to KB-104, contiguous. The research proposals (numbered KB-032 to KB-100) were renumbered by adding 4 because KB-032 to KB-035 were already in use; `docs/KB-ID-MAP.md` maps every proposed id to its id and rule. `data/knowledge-base-details.json` has the official wording for KB-036 to KB-104 (69 entries). Every source is an official host. KB-003, KB-004, KB-005 and KB-008 are `verified` (D24); KB-052 is the one entry left second-hand. Every detect rule from NX-R016 on is named by an entry.
- Tests: `test/kb.test.ts`. Two old assertions in it were changed; see D24 and the list in `docs/DECISIONS.md`.

## T27 DONE 2026-11-28: Detect rules NX-R016 to NX-R048
- Acceptance: 48 rules in total (NX-R001 to NX-R048). The new rules cover the removed `util.is*` family (NX-R016), `util.log` as must-fix (NX-R008), and the rest of the research proposals including the top-20 gaps. Rules that need type information are not implemented (D10). Text rules read configuration files (package.json, Dockerfile, compose, CI, systemd, PM2, Procfile, shell scripts, never `.env`) in `detect <dir>` (`src/detect/config-rules.ts`; custom checks in `src/detect/extra.ts`). Every rule states only what an official page says, has `limitations`, a confidence cap and a source. The sandbox test still passes.
- Tests: `test/detect-rules-t27.test.ts`, `test/detect-config-dir.test.ts`, positive and negative cases for each rule. An undeclared name or a bare parameter is an UNPROVEN site, not a finding.

## T28 DONE 2026-11-28: Recipes for the util.is* helpers
- Acceptance: two new recipes, `nexus.util-is-buffer` (to `Buffer.isBuffer`) and `nexus.util-is-typeof` (isBoolean, isNumber, isString, isSymbol, isFunction, isNull, isUndefined, isNullOrUndefined, isObject, isPrimitive). Seven recipes in total. Binding-aware: a local `util`, `Buffer` or `undefined` is never rewritten. A rewrite is SAFE only when the operand is side-effect free (and, for the forms that read it twice, a bare name or `this`); anything else is REVIEW with a reason. Comments and formatting inside the call survive (the operand text is never re-printed). `isDate`, `isRegExp`, `isError` and `process.assert` are not rewritten (D27 to D29).
- Tests: `test/util-is-buffer.test.ts`, `test/util-is-typeof.test.ts` (including a test that runs the removed helper's definition against the new expression on the same values), and the shared harness lookalikes in `test/recipe-harness.ts`.

## T29 DONE 2026-11-28: Opt-in runtime configuration recipe
- Acceptance: `nexus bump-runtime <dir>` moves a plain Node major literal to 24 in Dockerfile (official `node:` image tags only), `.nvmrc`, `.node-version`, `.tool-versions`, `package.json` engines.node and GitHub Actions `setup-node`. Dry run by default; `--write` needs a clean git tree (or `--force`); `--check` exits 1 when edits would be made; `--pin 24.x.y` is the only way an exact version is rewritten. A digest, a variable, an expression, a matrix list or a complex range is REVIEW and left unchanged. Edits are verified outside their ranges, JSON and YAML must still parse, writes are atomic with rollback. A glibc/alpine note is printed for image changes.
- Tests: `test/bump-runtime.test.ts` (32 tests).

## T30 DONE 2026-11-28: Dependency compatibility database
- Acceptance: `data/dependency-compat.json` (200 records, evidence date 2026-11-28) is validated by a zod schema and used by `nexus deps --target 24`. Verdicts, guards, vendor-evidence rule, staleness 30/90/180 and the options `--compat-file`, `--today`, `--strict`, `--fail-on` are in `docs/DEPENDENCY-COMPAT.md`. `NATIVE_HINTS` grew from 24 to 51 names. The 35 examples of `watchlist-patterns.md` give the same verdicts. Sources: `docs/DEPENDENCY-SOURCES.md`.
- Tests: `test/dependency-compat.test.ts` (76 tests), `test/deps.test.ts` (unchanged and passing).

## T31 DONE 2026-11-28: Ops kit, service fixtures, CLAUDE.md, packaging
- Acceptance: `ops/` holds the Claude Code kit from research (hooks, settings example, one runbook for each of Node 14, 16, 18, 20 and 22 to 24, prompts, templates, `OPEN-QUESTIONS.md`) with `CONFIRMED-FACTS.md` kept as researched. Five synthetic service fixtures are in `test/fixtures-services/` and a test runs NEXUS on them and asserts the numbers in each `EXPECTED.md`. Where the engine differed from the draft numbers, the engine was right and the file records why (section 0 of each `EXPECTED.md`). `CLAUDE.md` exists at the repository root and is identical to the kit template. `ops/` is included in the npm package and the portable bundle; the fixtures are not (D37).
- Tests: `test/fixtures-services.test.ts` (24 tests), `test/ops-kit.test.ts` (15 tests), and the package smoke test in `scripts/verify.mjs`, which now checks that the packed package and the bundle contain `data/dependency-compat.json` and `ops/`.

## T32 DONE 2026-11-28: Semicolon-less rewrites, shadowed Array and Object, dependency-database bounds
Already in the tree at the start of this session (audit HC-01, HC-03, HC-02, HC-04). Confirmed still present, and the full suite still passes. Not re-implemented.
- A SAFE `util.is*` rewrite that would start a statement with `(` is REVIEW `statement-starts-with-paren` (`src/recipes/util-is-typeof.ts`). Choice: REVIEW, not a leading semicolon (see the comment in that file).
- `Array.isArray` and `Object.assign` are not written when the file declares its own `Array` or `Object` (`file-declares-own-array`, `file-declares-own-object`).
- Dependency rules cannot start at `>=0.0.0` with verdict `supported`, and a rule that can never match fails `lintCompatRules`. sharp and argon2 old releases are not reported supported.
- Tests: `test/util-is-typeof.test.ts`, `test/util-is-array.test.ts`, `test/util-extend.test.ts`, `test/dependency-compat.test.ts`.

## T33 DONE 2026-11-28: Stop depending on typescript 7.0.2
- `typescript` ^7.0.2 is not a production dependency and not a devDependency. `require('typescript')` on that version exports only a version string. The devDependency for `tsc` is `typescript` 6.0.2, which loads `createSourceFile`. Production source imports `ts` from `ts-morph` and has no import of `typescript` (D43).
- Tests: `test/typescript-entry.test.ts`.

## T34 DONE 2026-11-28: One target-major constant
This TASKS number is the target-constant fix. It is not the recipe list commented as T34 in `src/recipes/t34-index.ts`.
- `src/core/target.ts` exports `TARGET_MAJOR`. The other target constants import it (D44). `MIN_NODE` in `doctor.ts` is named as the Node that runs NEXUS. The source-major list stays the D14 literal.
- `plan` from 18 to 22 is still unsupported, with the same note. `deps` for target 22 is still not evaluated, with the same reason.
- Tests: `test/target-major.test.ts`. The suggest import allowlist in `test/t37-corpus.test.ts` grew by `target.js` (see DECISIONS).

## T35 DONE 2026-11-28: A missing or unread folder is not CLEAN
- A path that is not a folder is NX-E101, exit 2 (`assertProjectDir` on the project commands).
- `detect` and `report` exit 2 with NX-E304 when they read no source file and no configuration file and had no skip and no per-file error. They do not print CLEAN. `report` writes no file (D45).
- A folder with one clean `.js` file is still CLEAN, exit 0.
- Tests: `test/empty-project.test.ts`. `test/project-dir.test.ts` still checks NX-E101.

## T36 DONE 2026-11-28: SEC-001 git must not run a program from the repository config
- A `.git/config` `core.fsmonitor`, hook, alias or `diff.external` does not run during dry-run `upgrade`, `init`, `doctor --project`, `scan`, `detect` or `run`. Commit identity comes from global or system config (D46).
- Tests: `test/security-hardening.test.ts`.

## T37 DONE 2026-11-28: SEC-002 do not print source secrets
- `scan`, `detect`, `run` (including `--diff` and `--patch-out`), `report` and `upgrade` replace canaries, `npm_` and `ghp_` tokens and card-shaped numbers with `[redacted]` on stdout, stderr, evidence files and the audit line. File and line stay (D47).
- Tests: `test/security-hardening.test.ts`.

## T38 DONE 2026-11-28: SEC-003 Claude hook quote splices
- `ops/claude-setup/hooks/guard-bash.mjs` and `.claude/hooks/guard-bash.mjs` (kept identical to `data/claude/hooks/guard-bash.mjs`) reject quote-spliced `--write`, `--execute`, `git commit -n`, `git bundle` and `cat .e""nv`. Plain blocked commands stay blocked. The ops self-test is still 22 block and 13 allow; the new cases are in vitest.
- Tests: `test/security-hardening.test.ts`, `test/ops-kit.test.ts`, `test/claude-guard.test.ts`.

## T39 DONE 2026-11-28: SEC-004 validate --execute environment
- The path provider passes a short allow-list (PATH with the chosen Node first, home and temp). `NPM_TOKEN` and similar parent variables are not copied. `.env` values are not stored in the stage log. A project `.npmrc` with a registry or an auth token outside the configured LEAP hosts is NX-W112 and npm is not started.
- Tests: `test/security-hardening.test.ts`. The existing redaction test in `test/validate.test.ts` still passes.

## T40 DONE 2026-11-28: SEC-005 dependency database pin
- `src/core/data-pin.ts` holds the sha256 of `data/dependency-compat.json`. The sidecar must match. A sidecar rewritten to the tampered bytes still fails. A custom `--compat-file` is not pinned (D48).
- Tests: `test/security-hardening.test.ts`.

## T41 DONE 2026-11-28: SEC-006 a missing manifest does not turn the check off
- A tree that contains `nexus.sh` or `nexus.cmd` fails ST-03 when `MANIFEST.sha256` is missing or when the database no longer matches the program pin. A developer checkout without those launchers stays `notRun` (D49). The portable bundle writes the manifest.
- Tests: `test/security-hardening.test.ts`. `test/selftest.test.ts` still expects `notRun` on this checkout and ok on a mini bundle that has a manifest and no launcher.

## T42 DONE 2026-11-28: SEC-007 file names in report.md and vscode output
- `report.md` cells go through `mdc()`. `detect --format vscode` skips a path that contains a control character, a bidi override or `<` (NX-W310).
- Tests: `test/security-hardening.test.ts`.

## T43 DONE 2026-11-28: SEC-008 a failed multi-file write restores the tree
- The audit line is appended before the first rename. A throw after the first file restores every file written in the run. The next `--write` on a dirty tree is still refused.
- Tests: `test/security-hardening.test.ts`.

## T44 DONE 2026-11-28: SEC-013 fleet verify needs an external anchor
- A truncated ledger or one rebuilt with a forged actor is not `ok` unless `--anchor` is a hash stored outside the file. The default, with no anchor, is `ANCHOR_REQUIRED`, exit 1. Structural `verifyChain` is unchanged (D50).
- Tests: `test/security-hardening.test.ts`, `test/fleet-read.test.ts`.

## T53 DONE 2026-11-28: recover a killed multi-file write
- `src/core/write-journal.ts` records original bytes in the git directory before the first rename. The next `run --write` or `apply` restores those bytes, removes a regular NEXUS temporary file, and reports a leftover symbolic link as NX-E606. A broken record is not applied.
- Tests: `test/write-journal.test.ts`.

## T52 DONE 2026-11-28: a generated directory that was not read is not CLEAN
- `detect` lists `dist`, `build` and `coverage` when they contain a source file, marks that directory skipped (`generated directory`), and does not open the files. The verdict is INCONCLUSIVE when there is no other finding. `node_modules` is not listed. A missing folder is still NX-E101 and an empty folder is still NX-E304. `--fail-on-inconclusive` was already exit 1.
- Tests: `test/confidence.test.ts`.

## T51 DONE 2026-11-28: report the V8 stack-trace API
- `Error.captureStackTrace` and `Error.prepareStackTrace` on the global `Error` are NX-R063 (requires-testing, REVIEW). A local `Error` and a plain `err.stack` split are not reported. Nothing is rewritten.
- Tests: `test/detect-rules-t27.test.ts`. Knowledge base KB-119.

## T50 DONE 2026-11-28: SEC-011 bound parser work
- `scan` does not read a configuration file over 2 MiB. A scan line longer than 4096 characters is not given to a version regex, and the whitespace in those regexes is bounded. YAML from a project is parsed with `maxAliasCount: 100`, and a document over 1 MiB is refused before parsing. A lockfile nested deeper than 32 is `package-lock.json is nested too deeply` (NX-E402), including when `JSON.parse` itself reports a stack overflow.
- Tests: `test/parser-bounds.test.ts`.

## T49 DONE 2026-11-28: SEC-009 a temporary write is exclusive
- `writeAtomic` opens its temporary file with `wx` and a random suffix. A pre-created temporary symlink is not followed, so the write cannot land in another file. The temporary name is removed when the rename fails. A crash between two files is still restored only inside the same process; a journal that survives SIGKILL is not part of this change.
- Tests: `test/safe-write-exclusive.test.ts`. `test/post-edit.test.ts` still checks that no temporary file is left and the mode is kept.

## T48 DONE 2026-11-28: SEC-019 doctor does not use a shell
- `doctor` starts git and npm with `shell: false`. On Windows, npm is `npm.cmd` through the checked `cmd.exe /d /s /c` form. The arguments stay `--version`.
- Tests: `test/doctor-spawn.test.ts`.

## T47 DONE 2026-11-28: SEC-017 refuse a sensitive output path
- `resolveOut` refuses a startup folder (`LaunchAgents`, `LaunchDaemons`, the Windows Startup menu), a shell startup file, an SSH file, a reserved device name (`CON`, `NUL.txt`) and a colon that is not a drive letter. A normal path outside the project is still accepted. A symbolic link is still `OUT_SYMLINK`.
- Tests: `test/p3-core-safe-out.test.ts`.

## T46 DONE 2026-11-28: SEC-010 do not follow a config symbolic link
- `scan`, `readLockfile`, the doctor probe and the upgrade project port lstat a config file before reading it. A symbolic link is skipped. The target's bytes are not in the report and not in the error text.
- Tests: `test/config-read.test.ts`.

## T45 DONE 2026-11-28: SEC-014 a typed name is not a verified identity
- BL-04 stays unmet (`IDENTITY_NOT_VERIFIED`) while `identityVerified` is false. NEXUS does not claim the person was checked (D51).
- Tests: `test/baseline-check.test.ts`, `test/baseline-init-record.test.ts`, `test/baseline-cross-cutting.test.ts`.

## T54 DONE 2026-12-03: `nexus undo` (E05)
Export a reverse patch and revert the last NEXUS commit cleanly, even after later unrelated commits when there are no conflicts.
- Acceptance:
  - `nexus undo <dir> [--commit <sha>] [--patch-out <file>] [--write]`: dry run by default.
  - Finds the latest commit on `HEAD` whose subject starts with `nexus: ` (or uses `--commit <sha>` after verifying it is an ancestor of `HEAD` and has a parent).
  - Generates the reverse patch (`git diff --no-ext-diff --no-textconv <sha> <sha>^`) and checks if it applies cleanly (`git apply --check`). Secret-shaped spans are redacted via `redactSecrets` before stdout or `--patch-out`.
  - `--patch-out <file>` validates the path via `resolveOut(..., { mustNotBeInside: dir, allowMissingParent: true })` and writes via `writeAtomic`.
  - `--write` requires a clean git tree (`assertSafeToWrite(dir, false)`) and global/system `gitIdentity(dir)`, applies the reverse patch (`git apply`), and commits only the changed files (`revert nexus: ...`) without pushing.
  - Works even after later unrelated commits when there are no conflicts; exits `1` when the reverse patch conflicts with current `HEAD` (leaving the tree untouched).
  - Exits `2` for missing dir (`NX-E101`), non-git dir, no NEXUS commit found, dirty tree on `--write`, missing git identity, or unsafe `--patch-out`.
- Tests: `test/undo.test.ts`.

## T55 DONE 2026-12-03: Phase 1A — Vendored/bundled file guard & bounded worker recovery
Port `is-vendored-or-bundled` heuristics from `openrewrite/rewrite` (`rewrite-javascript`) and worker timeout/crash recovery from `morluto/rea` (`JavaScriptAnalysisWorker`).
- Acceptance:
  - `src/core/vendored.ts` exports `detectVendoredOrBundled(relPath, text)` detecting `vendor/`, `bower_components/`, `*.min.*`, `*.bundle.*`, `sourceMappingURL=` trailers, and minified single-line bundles without touching normal source files.
  - `src/core/ast-pool.ts` accepts `ParallelAstOptions` (`workers`, `timeoutMs`, `maxOldGenerationSizeMb`) while remaining backward-compatible with `parallelAstRunner(workers)`.
  - Worker timeouts, non-zero exits, and worker errors return per-item `{ rel, error }` results rather than crashing the whole batch.
- Tests: `test/vendored-worker.test.ts`.

## T56 DONE 2026-12-03: Phase 1B — `DataTable` & `ScanningRecipe` hooks
Port `DataTable` / `InMemoryDataTableStore` and two-phase `ScanningRecipe` hooks from `openrewrite/rewrite` (`rewrite-core` / `rewrite-javascript`) with NEXUS secret redaction and CSV formula-injection safety.
- Acceptance:
  - `src/core/data-table.ts` exports `DataTable<Row>` and `InMemoryDataTableStore` with `insertRow`, `getRows`, `toJson`, and `toCsv` (RFC 4180, leading apostrophe on `=`, `+`, `-`, `@`, and `redactSecrets` on all string values).
  - `src/core/recipe.ts` adds optional `createAccumulator?()`, `scan?(sf, ctx, acc)`, and `finish?(acc, ctx)` hooks on `Recipe`, backward-compatible with all existing `analyse(sf, ctx)` recipes.
- Tests: `test/data-table.test.ts`.

## T57 DONE 2026-12-03: Phase 1C — Type & binding attribution diagnostics
Port `type-report` diagnostics from `openrewrite/rewrite` (`rewrite-javascript/rewrite/src/javascript/type-report.ts`) onto NEXUS's `resolveExpression` + optional `--type-aware` lookup.
- Acceptance:
  - `src/detect/type-report.ts` exports `buildTypeAttributionReport(sf, opts?)` and `formatTypeAttributionReport(entries)`.
  - Reports `module`, `local`, `global`, and `unproven` resolutions for call sites and property accesses, supports `onlyMissing` filtering, and redacts any secret-shaped spans.
- Tests: `test/type-report.test.ts`.

## T58 DONE 2026-12-03: Phase 1D — `nexus.add-parse-int-radix` opt-in recipe
Port `AddParseIntRadix` from `openrewrite/rewrite` (`rewrite-javascript/rewrite/src/javascript/cleanup/add-parse-int-radix.ts`) as a binding-aware opt-in NEXUS recipe.
- Acceptance:
  - `src/recipes/add-parse-int-radix.ts` rewrites global 1-argument `parseInt(x)` calls to `parseInt(x, 10)` with `confidence: 'SAFE'`.
  - Leaves 2-argument calls, `obj.parseInt(x)`, `Number.parseInt(x)`, and files/scopes with a local `parseInt` declaration untouched (`REVIEW` when shadowed, or ignored).
  - Registered in `OPT_IN_RECIPES` in `src/recipes/all.ts` as `nexus.add-parse-int-radix`.
- Tests: `test/phase1-recipes.test.ts`.

## T59 DONE 2026-12-03: Phase 2A — `nexus.modernize-octal-literals` opt-in recipe
Port `ModernizeOctalLiterals` from `openrewrite/rewrite` (`migrate/es6/modernize-octal-literals.ts`) to convert `0777` to `0o777` for ESM / Node 24 strict mode.

## T60 DONE 2026-12-03: Phase 2B — `nexus.modernize-octal-escape-sequences` opt-in recipe
Port `ModernizeOctalEscapeSequences` from `openrewrite/rewrite` (`migrate/es6/modernize-octal-escape-sequences.ts`) to convert `\123` in string literals to `\x53`.

## T61 DONE 2026-12-03: Phase 2C — `nexus.export-assignment-to-export-default` opt-in recipe
Port `ExportAssignmentToExportDefault` from `openrewrite/rewrite` (`migrate/typescript/export-assignment-to-export-default.ts`) to convert `export = x` to `export default x`.

## T62 DONE 2026-12-03: Phase 2D — `findAsyncCallbacksInSyncArrayMethods` detector helper
Port `AsyncCallbackInSyncArrayMethod` from `openrewrite/rewrite` (`recipes/async-callback-in-sync-array-method.ts`) as a pure AST detector helper in `src/detect/async-array-callback.ts`.
- Tests: `test/phase2-recipes.test.ts`.

## T63 DONE 2026-12-03: Phase 3A — `NodeRuntime` marker
Port `NodeRuntime` from `openrewrite/rewrite` (`rewrite-javascript/rewrite/src/javascript/node-runtime.ts`) into `src/core/node-runtime.ts`.

## T64 DONE 2026-12-03: Phase 3B — `MethodMatcher`
Port `MethodMatcher` from `openrewrite/rewrite` (`rewrite-javascript/rewrite/src/javascript/method-matcher.ts`) into `src/detect/method-matcher.ts`.

## T65 DONE 2026-12-03: Phase 3C — `nexus.prefer-optional-chain` opt-in recipe
Port `PreferOptionalChain` from `openrewrite/rewrite` (`cleanup/prefer-optional-chain.ts`) into `src/recipes/prefer-optional-chain.ts`.

## T66 DONE 2026-12-03: Phase 3D — `nexus.use-object-property-shorthand` opt-in recipe
Port `UseObjectPropertyShorthand` from `openrewrite/rewrite` (`cleanup/use-object-property-shorthand.ts`) into `src/recipes/use-object-property-shorthand.ts`.
- Tests: `test/phase3-openrewrite.test.ts`.

## T67 DONE 2026-12-03: Phase 4A — `nexus.remove-duplicate-object-keys` opt-in recipe
Port `RemoveDuplicateObjectKeys` from `openrewrite/rewrite` (`migrate/es6/remove-duplicate-object-keys.ts`) into `src/recipes/remove-duplicate-object-keys.ts`.

## T68 DONE 2026-12-03: Phase 4B — `nexus.order-imports` opt-in recipe
Port `OrderImports` from `openrewrite/rewrite` (`recipes/order-imports.ts`) into `src/recipes/order-imports.ts`.

## T69 DONE 2026-12-03: Phase 4C — Bounded source-map metadata inspector
Implement `src/core/source-map-inspect.ts` (size-bounded, symlink-safe, zero `sourcesContent` leakage).
- Tests: `test/phase4-openrewrite-rea.test.ts`.

## T70 DONE 2026-12-03: Phase 5A — `nexus.config.gitlab-ci-node-image` opt-in config recipe
Port GitLab CI `image:` Node version upgrade from `openrewrite/rewrite-gitlab` (`ChangeImageVisitor` / `UpgradeJavaVersion`) into `src/recipes/config/gitlab-ci-node-image.ts`.

## T71 DONE 2026-12-03: Phase 5B — `nexus.config.github-action-node-runtime` opt-in config recipe
Port GitHub Actions `actions/setup-node` major version bump (`@v1|@v2|@v3` -> `@v4`) and deprecated `runs.using: node12|node16` detection from `openrewrite/rewrite-github-actions` into `src/recipes/config/github-action-node-runtime.ts`.
- Tests: `test/phase5-ci-recipes.test.ts`.

## T72 DONE 2026-12-03: Phase 6A — `exportDataTablesContext` (from `rewrite-prethink`)
Port size-bounded, chunked DataTable CSV + Markdown schema export from `openrewrite/rewrite-prethink` (`ExportContext.java`) into `src/core/prethink-export.ts`.

## T73 DONE 2026-12-03: Phase 6B — `nexus.indexof-to-includes` opt-in recipe
Port `IndexOfReplaceableByContains` from `openrewrite/rewrite-static-analysis` into `src/recipes/indexof-to-includes.ts`.

## T74 DONE 2026-12-03: Phase 6C — `nexus.boolean-checks-not-inverted` opt-in recipe
Port `BooleanChecksNotInverted` from `openrewrite/rewrite-static-analysis` into `src/recipes/boolean-checks-not-inverted.ts`.
- Tests: `test/phase6-prethink-static.test.ts`.

## T75 DONE 2026-12-03: Phase 7A — Declarative `capture`/`and`/`or`/`not`/`pattern` engine
Port declarative pattern/capture combinators from `openrewrite/rewrite-templating` & `rewrite-javascript/templating/` into `src/declarative/pattern.ts`.

## T76 DONE 2026-12-03: Phase 7B — Focused-test (`.only` / `fdescribe` / `fit`) guard
Port focused-test guard from `openrewrite/rewrite-testing-frameworks` into `src/detect/focused-tests.ts`.
- Tests: `test/phase7-templating-testing.test.ts`.

## T77 DONE 2026-12-03: Phase 8A — OpenAPI / Swagger 2.0 spec detector
Port Swagger 2.0 vs OpenAPI 3.x detection from `openrewrite/rewrite-openapi` into `src/detect/openapi-spec.ts`.

## T78 DONE 2026-12-03: Phase 8B — Console-logging hygiene detector
Port console-logging detection from `openrewrite/rewrite-logging-frameworks` into `src/detect/console-logging.ts`.
- Tests: `test/phase8-openapi-logging.test.ts`.

## T79 DONE 2026-12-03: Phase 9A — Polyglot file-family classifier & ProgressReporter
Port `OmniParser` file-family classification and `ProgressBar` / `NoopProgressBar` from `openrewrite/rewrite-polyglot` into `src/core/polyglot.ts`.

## T80 DONE 2026-12-03: Phase 9B — Curated Node 24 recipe BOM bundles
Port curated BOM recipe bundles from `openrewrite/rewrite-recipe-bom` into `src/recipes/bom.ts`.
- Tests: `test/phase9-polyglot-bom.test.ts`.

## T81 DONE 2026-12-03: Phase 10A — `nexus.config.jenkinsfile-node-image` opt-in config recipe
Port Jenkinsfile Node Docker image upgrade and `tools { nodejs }` detection from `openrewrite/rewrite-jenkins` into `src/recipes/config/jenkinsfile-node-image.ts`.

## T82 DONE 2026-12-03: Phase 10B — Recipe metadata meta-linter
Port recipe metadata hygiene checks from `openrewrite/rewrite-rewrite` into `src/recipes/meta-lint.ts`.
- Tests: `test/phase10-jenkins-meta.test.ts`.

## T83 DONE 2026-12-03: Phase 11A — AWS SDK v2 (`aws-sdk`) usage detector
Port AWS SDK v2 detection from `openrewrite/rewrite-third-party` into `src/detect/aws-sdk-v2.ts`.

## T84 DONE 2026-12-03: Phase 11B — `package.json` redundant & relocated dependency detector
Port redundant/relocated dependency checks from `openrewrite/rewrite-java-dependencies` into `src/detect/package-json-hygiene.ts`.
- Tests: `test/phase11-thirdparty-deps.test.ts`.

## T85 DONE 2026-12-03: Phase 12A — Legacy date-library (`moment`) detector
Port `no-joda-time` pattern from `openrewrite/rewrite-joda` into `src/detect/legacy-date-libs.ts`.

## T86 DONE 2026-12-03: Phase 12B — Legacy HTTP client & weak TLS protocol detector
Port HTTP client & TLS modernization checks from `openrewrite/rewrite-okhttp`/`rewrite-netty` into `src/detect/legacy-http-tls.ts`.
- Tests: `test/phase12-joda-okhttp.test.ts`.

## T87 DONE 2026-12-03: Phase 13A — Legacy observability & `process.hrtime()` detector
Port observability modernization checks from `openrewrite/rewrite-micrometer` into `src/detect/observability-legacy.ts`.

## T88 DONE 2026-12-03: Phase 13B — Binding-aware `node:crypto` legacy API detector
Port crypto/security deprecation checks from `openrewrite/rewrite-migrate-java` into `src/detect/crypto-legacy.ts`.
- Tests: `test/phase13-micrometer-migrate.test.ts`.

## T89 DONE 2026-12-03: Phase 14A — DevCenter Node 24 readiness scorecard
Port DevCenter KPI scorecard rollups from `moderneinc/rewrite-devcenter` into `src/core/devcenter-scorecard.ts`.

## T90 DONE 2026-12-03: Phase 14B — Offline CVE upgrade card evaluator
Port CVE version+exposure card evaluation from `moderneinc/cve-2026-22732` into `src/core/cve-upgrade-card.ts`.
- Tests: `test/phase14-devcenter-cve.test.ts`.

## T91 DONE 2026-12-03: Phase 15A — Remove redundant else after terminating branch (`nexus.remove-redundant-else`)
Port `RemoveRedundantElse` from `moderneinc/recipes-go` into `src/recipes/remove-redundant-else.ts` (registered in `OPT_IN_RECIPES` in `src/recipes/all.ts`).
- Tests: `test/remove-redundant-else.test.ts`.

## T92 DONE 2026-12-03: Phase 15B — Collapse identical if/else branches (`nexus.all-branches-identical`)
Port `AllBranchesIdentical` from `moderneinc/recipes-go` into `src/recipes/all-branches-identical.ts` with condition side-effect guard and block-scoping preservation (registered in `OPT_IN_RECIPES` in `src/recipes/all.ts`).
- Tests: `test/all-branches-identical.test.ts`.

## T93 DONE 2026-12-03: Phase 16A — Merge collapsible if statements (`nexus.merge-collapsible-if`)
Port `MergeCollapsibleIf` from `moderneinc/recipes-go` into `src/recipes/merge-collapsible-if.ts` with operator-precedence parenthesization (registered in `OPT_IN_RECIPES` in `src/recipes/all.ts`).
- Tests: `test/merge-collapsible-if.test.ts`.

## T94 DONE 2026-12-03: Phase 16B — Simplify if-return-bool (`nexus.simplify-if-return-bool`)
Port `SimplifyIfReturnBool` from `moderneinc/recipes-go` into `src/recipes/simplify-if-return-bool.ts` with JS/TS truthiness preservation (`Boolean(...)` for non-boolean expressions) (registered in `OPT_IN_RECIPES` in `src/recipes/all.ts`).
- Tests: `test/simplify-if-return-bool.test.ts`.

## T97 VERIFIED 2027-01-01 (release qualification pending): Metadata-only core fix history and report recheck (NX-AUD-005, increment A)
User requested this security remediation following NX-AUD-001. Separate branch from baseline because earlier branches do not have verified commits. Project fix records and baseline findings to allowlisted file/rule/line/status metadata. Never read legacy history/baseline files or copy raw source snippets, diff content or arbitrary free text into new records, report cards, or generated core/API recheck prompts. Keep local line mapping and detection behavior, strictly scope transient Git diff. Change existing policy-conflicting core tests to assert no raw data and preserve resolution and review behavior. New filenames intentionally isolate metadata from legacy data. Increment B migrates the VS Code store, renderer and prompt to the common contract; local read-only `review-history` bridge and explicit clipboard-only handoff. No automatic baseline write on detection, no automatic external dispatch. Increment C makes CLI, report and HTTP review snapshots read-only and coverage-aware, refuses inferred resolution without local change and analyzed source evidence, and makes HTTP recheck stateless. Static HTML has clipboard-only recheck. Full Linux verification passed on 2027-01-01; release qualification remains pending before DONE (real Windows VDI, live VS Code and approved banking test fixtures).
