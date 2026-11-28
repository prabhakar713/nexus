# NEXUS specification

## 1. Purpose
NEXUS helps engineers migrate Node.js microservices (JavaScript and TypeScript) from one Node.js major version to another. The supported path is any source major from 14 through 23 (including 14, 16, 18, 20 and 22) to Node 24. `plan` evaluates every major in between.
It is **read-first and change-last**: it discovers, reports and plans before it transforms anything, and every transformation is deterministic, tested and reviewable as a normal git diff.
It is a helper for people and for AI agents. It never deploys, merges or pushes, and it does not decide business behaviour.

## 2. Environment
- NEXUS runs on Node.js **22.12 or newer** (dependency engines require it; see D3). Run it on a build host or developer machine, **not** on the migrated service's Node runtime.
- Cross-platform target: Linux, macOS, Windows. This session ran on macOS arm64 with Node.js v24.22.3 (`docs/VERIFICATION.md`). Windows PowerShell has not been run.
- Language: TypeScript, ESM, strict. Parser and rewriter: ts-morph 28. Test runner: vitest 5.

## 3. What exists today (all covered by `npm run verify`)
| Module | File | Status |
|---|---|---|
| Scanner (read-only) | `src/scanner/index.ts` | DONE. Node versions (package.json engines.node, .nvmrc, .node-version, .tool-versions, Dockerfile, docker-compose images), engines.node class, `@types/node` against the target, propose-only suggestions, frameworks, package manager, module type, CI (GitHub Actions, Jenkinsfile, GitLab CI), PM2 and systemd references, native-module hints, generated directories, warnings, per-file status, and an explicit `notScanned` list |
| Detect rules (read-only) | `src/detect/` | DONE. 48 rules NX-R001 to NX-R048 (table rules, custom checks in `src/detect/extra.ts`, and text rules for configuration files in `src/detect/config-rules.ts`); binding-aware; every finding has a confidence (SAFE, REVIEW, UNPROVEN); each rule lists its `limitations`; the report has a verdict and coverage; reports file and line only |
| Binding proof, edits | `src/core/binding.ts`, `src/core/edit.ts`, `src/core/confidence.ts`, `src/core/project.ts` | DONE. Pure modules: resolve a name to a Node.js module or to a local binding; range-bounded text edits with byte and syntax verification; verdict and coverage logic |
| Version knowledge base | `data/knowledge-base.json`, `src/kb/index.ts` | DONE. 104 entries (`data/knowledge-base-details.json` holds the official wording for 69 of them). Researched majors 15 through 26; supported sources 14 through 23 targeting 24; unresearched majors are reported, never guessed |
| Recipe framework | `src/core/recipe.ts`, `src/core/runner.ts`, `src/core/git.ts`, `src/recipes/index.ts` | DONE. A recipe is a pure `analyse(sf)` that returns sites with a confidence; only SAFE sites carry edits. Dry run by default; `--write` needs a clean git tree; optional branch, commit, diff and patch; `--check`; verified atomic write with rollback |
| Plan and apply | `src/core/plan.ts`, `src/core/apply.ts`, `src/core/safe-write.ts` | DONE. `run --plan-out` writes a plan with no source text; `apply` refuses unless HEAD, a clean tree, every file hash and the recomputed edits match |
| Project plan | `src/commands/project-plan.ts`, `src/core/node-version.ts` | DONE. `plan --project` reads the declared Node version and builds one rung per major to 24; fails closed |
| Recipes | `src/recipes/util-is-array.ts`, `src/recipes/import-assertions.ts`, `src/recipes/fs-access-constants.ts`, `src/recipes/util-extend.ts`, `src/recipes/slowbuffer.ts`, `src/recipes/util-is-buffer.ts`, `src/recipes/util-is-typeof.ts` (shared code in `src/recipes/util-family.ts`) | DONE. Seven recipes. Binding-aware. Each states what it does not rewrite |
| Runtime configuration recipe (opt-in) | `src/core/runtime-bump.ts`, `src/commands/bump-runtime.ts` | DONE. `nexus bump-runtime`: plain Node major literals in Dockerfile, `.nvmrc`, `.node-version`, `.tool-versions`, `engines.node` and `setup-node` to 24. Not a registry recipe (D30) |
| Dependency database | `data/dependency-compat.json`, `src/core/dependency-compat.ts` | DONE. 200 records, evidence date 2026-11-28, zod schema, verdicts, staleness. `docs/DEPENDENCY-COMPAT.md` |
| Operator kit | `ops/`, `CLAUDE.md` | DONE as files; hooks run under Node 24 on macOS only. `ops/README.md` |
| Audit log | `src/core/audit.ts` | DONE. One append-only JSON line; redacts sensitive flag values; counts only |
| Config | `src/core/config.ts` | DONE. YAML, ordering, per-service from/to, `supportedUpgrade` |
| Report | `src/commands/report.ts` | DONE. File and line only; evidence stays outside the project |
| Dependencies | `src/commands/deps.ts`, `src/core/lockfile.ts` | DONE. Lockfile version 2 or 3 in full; version 1 read-only and `partial` with a `missing` list; never writes or regenerates a lockfile |
| Study | `src/commands/study.ts` | DONE. Counts by rule, severity and confidence across an evidence folder; no paths, no source |
| Certificates | `src/commands/certs.ts` | DONE. No PEM text and no subject names |
| Validate | `src/commands/validate.ts` | DONE. Without `--execute`, every stage is not run |
| Migrate-all | `src/commands/migrate.ts` | DONE. One failure does not stop the others |
| SBOM | `src/commands/sbom.ts` | DONE. Minimal CycloneDX 1.5 inventory, not the bank's SCA tool. Lockfile version 1 gives a partial inventory, marked in the document |
| CLI | `src/cli/index.ts` | DONE for the commands below |
| Environment check | `src/commands/doctor.ts` | DONE. Reports names and yes/no facts only |
| Portable bundle | `scripts/make-portable.mjs` | DONE. Folder that needs only Node 22.12+; no native binaries (checked) |
| Verification | `scripts/verify.mjs` | DONE. Build, typecheck, tests, CLI smoke tests, packed-install test, portable-bundle test |

Why this shape is used for the bank: `docs/WHY-NEXUS.md`. Remaining work is `docs/TASKS.md` (T14 is blocked) and then `docs/ENTERPRISE-IMPROVEMENTS.md`.

## 4. CLI contract
### Exit codes (one contract for every command)
| Code | Meaning |
|---|---|
| **0** | Success. For `detect`, no finding at or above `--fail-on` (or no `--fail-on` given). For `plan --project`, status `ok` or `already-target` |
| **1** | A result the caller asked to treat as failure: `detect` finding at or above `--fail-on`; `detect --fail-on-inconclusive` with verdict INCONCLUSIVE; `run --check` where edits would be made; `validate` with a failed stage |
| **2** | Usage error, runtime error, a refused write or refused `apply`, a rolled-back write, ANY per-file error (a file that could not be read, parsed or written), a failed service in `migrate-all`, or `plan --project` status `unknown`, `ambiguous` or `unsupported` |

Error (2) wins over findings (1). `--quiet` (or `-q`) removes only the banner of `info` and the informational notes on stderr; it never hides a result, an error, or changes an exit code. Output is JSON on stdout. Errors go to stderr prefixed `nexus:`.
Every command that processes files reports a per-file status in its JSON: `{file, status: ok|skipped|error, reason?}` (field `files`; `scan` uses `fileStatus`). A skipped file (symbolic link, over 2 MiB, not valid UTF-8, binary keystore) is listed with its reason and is never silently dropped.

### Confidence, verdict and coverage (T16)
- Every detect finding and every recipe site has a **confidence**: `SAFE` (the name is proven to be the Node.js API through an import, a require, a const alias or createRequire, and a rewrite would be mechanical), `REVIEW` (resolved, but a person must decide: a destructured require used as a value, an assignment target, a rule such as NX-R012 whose replacement depends on argument types), `UNPROVEN` (the receiver or module could not be resolved).
- **Recipes write only SAFE sites.** REVIEW and UNPROVEN sites are reported with file and line and left byte-for-byte unchanged.
- `UNPROVEN` sites that are not findings (a dynamic `require(name)` or `import(name)`, a computed property on a Node.js module, a spread of a module or a rest element of a destructured require, a reassignable alias, an undeclared name that matches a rule, options or arguments that cannot be read) are listed in `unproven` with a reason.
- The detect report has `verdict`: `FINDINGS` when at least one resolved finding exists; `CLEAN` only when nothing was found AND every file was analysed AND no site is UNPROVEN; otherwise `INCONCLUSIVE`. `complete` is false whenever any site is UNPROVEN or any file was skipped or errored. `coverage` holds `resolved` over `total` candidate sites, the counts by confidence, and the file counts.
- A clean-looking scan is not a proof. INCONCLUSIVE means "NEXUS cannot rule a problem out".

### Commands
| Command | Behaviour |
|---|---|
| `nexus info` | Prints version, Node version, platform (nothing with `--quiet`) |
| `nexus doctor` | Checks Node version, platform, git, npm, temp folder, proxy variable names, knowledge base, parser. Exit 2 if a required check fails |
| `nexus scan <dir>` | Read-only configuration report (`ScanReport` in `src/scanner/index.ts`), including `enginesClass`, `typesNode`, `suggestions` (text only; `scan` itself never writes; the opt-in `bump-runtime` command can apply the plain-literal ones), `notScanned` and `fileStatus`. An unparseable package.json, workflow or compose file is a per-file error (exit 2) |
| `nexus detect <dir> [--fail-on <severity>] [--fail-on-inconclusive]` | Read-only. `DetectReport`: findings with `file`, `line`, `ruleId`, `severity`, `message`, `confidence`; plus `unproven`, `coverage`, `verdict`, `complete`, `files`. Severities: `must-fix`, `requires-testing`, `verify`, `recommended` |
| `nexus plan --from <n> --to <m>` | Knowledge-base entries for majors n+1 through m, plus `majorsWithoutEntries`, `unresearchedMajors`, and `upgrade.supported` (true only for a source in 14 through 23 and a target of 24) |
| `nexus plan --project <dir>` | Reads the declared Node version (engines.node, .nvmrc, .node-version, .tool-versions, Dockerfile `FROM node:`, docker-compose images, CI versions) from the scanner. A single version uses its major; a semver range uses its LOWEST allowed major (it may be running there, and a plan from there covers every later major); anything else is `ambiguous`. Output: `status`, `current`, `sources`, `rungs` (one per major from current+1 to 24, each with its `kbEntries` and `detectRules`), `kbEntries`, `continuous`, `detectRules` (rules whose `sinceMajor` is on the path) and `detectRulesAlreadyActive`. Statuses: `ok`, `already-target` (exit 0); `unknown` (nothing declared), `ambiguous` (a value such as `lts/*`, `latest`, a variable, a range with no lower bound, or text that is not a version, in ANY source), `unsupported` (lowest declared major below 14 or above 24) (exit 2, JSON still printed). Disagreeing sources use the lowest major and add a warning. `--project` cannot be combined with `--from` or `--to` |
| `nexus recipes` | Lists recipes with `id`, `description`, `appliesTo`, `risk`, `bankingSensitive` |
| `nexus run <dir> --recipe <id...> [--write] [--force] [--branch <name>] [--commit] [--diff] [--patch-out <file>] [--check] [--plan-out <file>]` | Dry run unless `--write`. `--write` refuses outside a git repository or on a dirty tree. `--force` skips that check and is for people with a backup only. `--branch` and `--commit` require `--write`. `--commit` commits only changed files with message `nexus: <recipe ids>` and never pushes. It fails if git has no user.name and user.email. `--diff` or `--patch-out` adds a `patch` string to the JSON report. `--check` is a dry run that exits 1 when any edit would be made and cannot be combined with `--write`. `--plan-out` writes a plan (below) from a dry run; it needs a clean git tree, the file must be outside the project, and it cannot be combined with `--write`. The report adds `sites` (file, line range, recipe, confidence, reason, action), `confidenceCounts`, `files`, `check`, `plan` and `rolledBack`. `changed` stays `[{file, edits}]` |
| `nexus apply <dir> --plan <file>` | Applies a plan. Refuses (exit 2, nothing written) unless: the plan parses and its digest matches; it was made by this NEXUS version with this recipe set; the plan file is outside the project; the git tree is clean; git HEAD equals the plan's HEAD; every planned file exists and has its recorded before-hash; a fresh analysis produces exactly the planned edit set. A plan is effectively single use: after `apply` the tree is dirty |
| `nexus config validate <file>` | Prints the normalised config JSON, or a JSON list of `{path, message}` and exits 2 |
| `nexus report <dir> --from <n> --to <m> --out <evidenceDir> [--format json\|jsonl\|csv]` | Default `json`: writes `report.json` and `report.md` outside the project (register ids `MIG-001` upward, each with a `confidence`; the markdown shows the verdict, must-fix first, the UNPROVEN sites and any files not analysed). `jsonl` writes `findings.jsonl` and `csv` writes `findings.csv` instead, with the FIXED columns `id, kbId, ruleId, severity, confidence, file, line, status` and no code. CSV is RFC 4180 and a cell starting with `=`, `+`, `-` or `@` gets a leading apostrophe. Exit 2 when any file errored. Stages build, tests, security scan and performance are `not run` |
| `nexus study <evidenceRoot>` | Reads each service folder (`findings.jsonl`, else `report.json`) and counts findings by rule, severity and confidence across services. Output has no paths, lines or source. A folder with no evidence is `skipped`; an unreadable file or a row outside the fixed schema is an `error` (exit 2) |
| `nexus bump-runtime <dir> [--write] [--force] [--check] [--pin <24.x.y>]` | Opt-in. Moves Node version literals to 24 in Dockerfile (official `node:` tags), `.nvmrc`, `.node-version`, `.tool-versions`, `package.json` engines.node (`>=N`, `^N`, `N`, `N.x`) and GitHub Actions `setup-node` `node-version`. Dry run by default; `--write` needs a clean git tree unless `--force`; `--check` exits 1 when edits would be made and cannot be combined with `--write`; `--pin` must be `24.x.y` and is the only way an exact version is rewritten. Other values are REVIEW and left unchanged. Verified like `run`; rolled back on failure. Report: `dir, target, mode, filesScanned, changed, totalEdits, sites, notes, skipped, errors, check, rolledBack` (no source text). Exit 2 on any error |
| `nexus deps <dir> --target <major> [--compat-file <path>] [--today <date>] [--strict] [--fail-on <verdict>]` | Reads `package-lock.json`. Versions 2 and 3 in full. **Version 1 is read read-only** and the result has `partial: true` and `missing: [engines, hasInstallScript, peer, direct-vs-transitive]`: only what a v1 lockfile holds is reported, `directCount` and `transitiveCount` are null, and empty lists for the missing fields mean unknown, not none. A missing lockfile, invalid JSON, or an unknown or absent version exits 2. A lockfile is never written or regenerated. Engines are described as declared, not proven. With `--target 24` the report has a `compat` section: a verdict per locked package from `data/dependency-compat.json`, coverage, database age, and the options in `docs/DEPENDENCY-COMPAT.md`. With another target `compat.evaluated` is false |
| `nexus certs <dir>` | Certificate inventory. Output has no PEM text and no subject names. A private key is `private-key-present` only. A certificate that cannot be parsed is a per-file error (exit 2) reported without quoting the file |
| `nexus validate <dir> --node <major> [--provider docker\|path\|none] [--node-bin <path>] [--execute] [--allow-scripts] [--out <dir>]` | Running a service's scripts runs its code. Do this only in a sandbox with synthetic data. Without `--execute`, every stage is `not-run` with reason `execute not requested`. Provider `none` uses reason `no runtime provider available`. A missing script is reason `script not defined`. Docker runs against a temporary copy and does not mount the real repository read-write. Exit 1 if a stage failed |
| `nexus migrate-all --config <file> --out <dir> [--write] [--concurrency <n>]` | Runs services dependencies-first. One failure does not stop the others. A service whose dependency failed or was skipped is skipped. A service is failed when its recipe run or its detect had a per-file error. Writes `summary.json` and `summary.md`. Exit 2 when any service failed |
| `nexus sbom <dir> --out <file>` | Minimal CycloneDX 1.5 JSON. Not a replacement for the bank's approved SCA tooling. Lockfile version 1: the file stays a valid CycloneDX document with `nexus:partial`, `nexus:missing` and `nexus:lockfileVersion` in `metadata.properties`; entries whose version is not plain semver (a git or file reference) are left out and counted in `nexus:skipped-non-registry-versions`; the printed result also has top-level `partial` and `missing` |

### Plan file (T18)
`nexus run --plan-out` writes JSON with: `planFormat`, `nexusVersion`, `git.head`, `recipes`, `recipeSetHash` (sha256 of the sorted recipe ids and the NEXUS version), `files` (per file: `file`, `beforeSha256`, `afterSha256`, and `edits`: `recipe`, `startLine`, `endLine`, `confidence`), and `planDigest` (sha256 of the canonical body). It contains no source text. The digest detects any later change to the file; it is integrity, not authenticity (it is not a signature).

### Verified writes (T19)
Recipes return range-bounded edits against the original text, and NEXUS splices them. After each file is written (to a temporary file in the same directory, then renamed, so a reader never sees a half-written file) NEXUS reads it back and checks: (a) the bytes are exactly the planned bytes and everything outside the edited ranges is identical to the original (this keeps CRLF, a byte-order mark and tabs); (b) the file re-parses with no new syntax diagnostic. A file must also still equal the bytes that were analysed. If any check or write fails, every file written in that run is restored from the bytes read before the write, the report has `rolledBack: true`, and the exit code is 2. If any file had an analysis error, nothing is written. A dry run performs checks (a) and (b) in memory and reports a failing file as an error.

Global option `--audit-log <path>` (environment `NEXUS_AUDIT_LOG`). When set, the path is checked before the command runs. An unwritable path prints `nexus: ...` on stderr and exits 2, and the command does not run. After the command, one JSON line is appended: `ts`, `user`, `command`, `args` (values of flags whose names contain token, password, secret or key are `[redacted]`), `cwd`, `nodeVersion`, `exitCode`, `durationMs`, `summary` (counts only). File contents and environment values are not logged.

## 5. Safety model (enforced by code and tests, do not weaken)
1. Read-only by default. `scan` and `detect` never write.
2. `--write` requires a clean git working tree, so every change is one reviewable diff. A change is written only when it is SAFE, verified after the write, and restored if anything fails.
3. Never follows symlinks out of the project. Skips `node_modules`, `dist`, `build`, `coverage`, `.git`, `*.d.ts` when transforming. Files over 2 MiB are skipped and listed in `skipped`. A UTF-8 byte-order mark and CRLF line endings are preserved.
4. Findings, reports, plan files and tables never contain source code or environment values.
5. No network access, no telemetry. Recipe and detect modules are checked by `test/sandbox.test.ts`: no write-capable fs API, no network module, no child process, no clock or random, no dynamic require or import.
6. Banking-sensitive recipes are flagged and need domain-owner approval before use.

## 6. Data model
- `Recipe`: `id`, `description`, `appliesTo` (Node major), `risk`, `bankingSensitive`, `analyse(sf) -> Site[]` (pure; a `Site` has `confidence`, `reason`, `startLine`, `endLine`, `edits`, and `cleanup` for a follow-up such as removing an unused import). `apply(sf)` is derived from `analyse`.
- `DetectRule`: `id`, `module`, `members`, `severity`, `sinceMajor`, `message`, `source`, `confidence` (the highest a finding of that rule can have), `limitations` (what the rule cannot see).
- `KbEntry`: `id`, `title`, `introducedIn` (major or null), `scope` (`major` or `continuous`), `category`, `classification`, `evidence` (`verified` or `second-hand`), `source`, `detectRuleIds`, `action`.
- Detection limits (documented, not hidden): per-file in-memory parsing means no cross-file type information. Rules that need types (`fs.truncate` with a file descriptor, `dirent.path`, Buffer versus string `.slice`) are NOT implemented and must not be auto-rewritten.

## 6a. Known limits
- The util-is-array recipe does not rewrite `const { isArray } = require('util')`. Rule NX-R009 reports it for manual change.
- The scanner reads declared configuration only. It cannot know what a production host actually runs.
- Detect rules find API names bound to Node modules. They do not find usage inside dependencies.
- A name that is not declared anywhere in the file and is not imported is reported as UNPROVEN (it may be a global defined elsewhere), never as a finding.
- The dependency database is a dated snapshot (2026-11-28) of author and vendor statements. It does not know private packages and is not a test result. See `docs/DEPENDENCY-COMPAT.md`.
- NX-R012 (Buffer constructor) never proposes or applies a replacement: it depends on the argument type, which NEXUS cannot see. NX-R013 (process.binding) and NX-R014 and NX-R015 are detect-only. See `docs/OPEN-ITEMS.md` for what could not be confirmed.
- Kubernetes manifests, Helm charts, Terraform, AWS CloudFormation, Azure DevOps pipelines, Bamboo and TeamCity are NOT scanned. A project that pins Node there will look like it declares nothing, or a different version.
- Analysis and rewrites are per file. A wrapper or re-export defined in another file is not followed.

## 7. Non-goals (deferred)
Dashboard, database-backed knowledge store, AI-authored recipes, auto-merge, auto-deploy, secret removal.
