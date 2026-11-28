# Why NEXUS, compared with jscodeshift and OpenRewrite

NEXUS is the bank's governed path from a service's current Node.js (any major from 14 through 23, including 14, 16, 18, 20 and 22) to Node.js 24. jscodeshift and OpenRewrite are useful references. They are not runtimes NEXUS calls, and their code is not copied here (decision D1: ts-morph is the only transformation engine).

## What those tools are

jscodeshift is a codemod runner. A script walks a syntax tree, can do a dry run, and can choose a parser. It does not know which Node.js version a service is on. It does not refuse a dirty git tree. It rewrites whatever the script says, including a lookalike local name when the script matches text instead of a binding.

OpenRewrite is a recipe catalog. The recipe `org.openrewrite.node.migrate.upgrade-node-24` runs 32 API recipes (22 with an automatic fix, 10 that only mark the code) plus 3 configuration recipes (`engines.node`, `.nvmrc` and `.node-version`, GitHub Actions `setup-node`). It does not upgrade dependencies, TLS, hosts, or banking behaviour, and the research found no Node-specific Dockerfile recipe. These counts are from `research/openrewrite-moderne.md` (my count there); NEXUS did not run OpenRewrite. Its CLI is free only for open source; a private-repository licence is still `docs/OPEN-ITEMS.md` item 1. NEXUS does not shell out to `mod` or `npx codemod`.

## What NEXUS does for this bank

- Rewrites are binding-aware. A local `util`, `fs`, or `Buffer` is not treated as the Node.js built-in. Detect and rewrite are separate, so a person reviews findings before any write.
- Dry run is the default. `--write` runs only when the git working tree is clean (`src/core/git.ts`, `src/core/runner.ts`).
- `nexus run --branch` and `--commit` can put the change on a new branch and commit only the files that changed, with message `nexus: <recipe ids>`. NEXUS never pushes.
- `nexus plan` evaluates every major between the service's Node and 24. A plan from 14, 16, 18, 20, or 22 does not skip the majors in between (`src/kb/index.ts`, `data/knowledge-base.json`).
- Reports and findings are file and line only. Evidence directories are refused when they sit inside the project.
- An optional audit log is one JSON line per command. Flag values whose names contain token, password, secret, or key are redacted. The log stores counts, not file contents (`src/core/audit.ts`).
- Recipes that could change a number, a comparison, an order, or a security decision are marked `bankingSensitive`.
- `nexus run --diff` adds a `patch` string to the JSON report, and `--patch-out` writes a patch `git apply` can apply. The default JSON report, without those flags, does not include a patch. The patch is not copied into the audit summary.
- **Confidence labels.** Every finding and every recipe site is SAFE, REVIEW or UNPROVEN. A recipe writes only SAFE sites; the rest are listed with file and line and left untouched. A jscodeshift script rewrites whatever it matches.
- **INCONCLUSIVE instead of a false CLEAN.** A scan reports CLEAN only if every file was read and no site (a dynamic require, a computed property, a spread, an undeclared name) was left undecided. Otherwise it says INCONCLUSIVE, with coverage numbers.
- **Plan, then apply, with a hash guard.** `nexus run --plan-out` writes a plan with no source text. `nexus apply` writes only if git HEAD, a clean tree, every file hash and a fresh recomputation of the edits all still match the plan. `--check` fails a pipeline when edits would be made.
- **Post-edit verification.** Edits are range-bounded. After each write NEXUS re-reads the file, proves the bytes outside the edit are identical and the file still parses, and if anything fails restores every file written in that run.
- **One exit-code contract.** 0, 1, 2 mean the same on every command, and a per-file error is never hidden by `--quiet` or a lower code.
- **Older projects.** `deps` and `sbom` can read a lockfileVersion 1 file, read-only, and say exactly what it does not contain.
- **A dependency compatibility database.** `nexus deps --target 24` gives each locked package a verdict (blocker, replace, upgrade, verify, unknown-package, supported) from author and vendor evidence dated 2026-11-28, says how old the data is, shows when a vendor statement and the registry `engines` disagree, and treats an unknown package as unknown, never as fine (`docs/DEPENDENCY-COMPAT.md`). Neither tool does this for a Node 24 plan.
- **A runtime configuration recipe, opt-in.** `nexus bump-runtime` moves plain Node major literals in Dockerfile, `.nvmrc`, `.node-version`, `.tool-versions`, `engines.node` and `setup-node` to 24 with the same guards as `run`. It never touches a digest, a variable or an exact version unless an approved `--pin` is given.
- **Fail-closed planning.** `nexus plan --project` reads the project's own Node version and refuses to guess (`lts/*`, a variable, nothing declared).

## Counts from the code (28 Nov 2026)
Imported from the modules, not copied from an older document:
- 63 detect rules, NX-R001 through NX-R063 (`ALL_RULES`)
- 18 code recipes (`RECIPES` in `src/recipes/index.ts`)
- 8 config recipes (`CONFIG_RECIPES`)
- 12 suggest proposals (`SUGGESTIONS`). `nexus suggest` can offer them. `nexus run` does not apply them
- 116 knowledge-base entries
- 51 native-module hint names

## Coverage, by number
Source: `research/coverage/coverage-matrix.md` (85 rows, snapshot 2026-11-28, written before T26 to T31), then recounted after T26 to T31 (D41). The recount matches a row to NEXUS when a current detect rule cites the row's DEP code, or a recipe or `bump-runtime` does the change. It is a count, not a row-by-row audit (`docs/OPEN-ITEMS.md` item 30). This table was not redone after rules NX-R049 to NX-R060 or the later recipes, so it can undercount what the engine does now. The live counts are the list above.
| | Matrix, before T26 to T31 | After T26 to T31 |
|---|---|---|
| Rows with a NEXUS rewrite | 5 | 14 |
| Rows with a NEXUS detect rule only | 19 | 39 |
| Rows NEXUS does not cover | 61 | 32 |
| Rows that break a Node 24 move (scope IN, 46) not covered | 29 | 11 |
| P0 rows not covered | 5 of 12 | 3 of 12 |

Rewrite rows added: `util.isBuffer` and the `typeof` family (CM-032, CM-033, CM-034, CM-035, CM-038; a call whose operand has side effects is still left for a person, D27) and the four configuration rows (CM-001 to CM-004, plain literals only, D32).

**Where NEXUS is still behind.**
- Rewrites. OpenRewrite has 39 rewrite-capable rows in the matrix and the userland migrations have 44. The T31 recount credited NEXUS with 14 rewrite rows. That row count was not recomputed. The engine now registers 18 code recipes and 8 config recipes, and 12 suggest proposals that do not write by themselves. A rewrite still needs proof, so most matrix rows stay detect-only or uncovered.
- At that same T31 recount, three P0 rows were still not covered: unhandled promise rejections (CM-023), the OpenSSL 3.5 legacy algorithm and key-size rejections (CM-024), and hosts with an older glibc (CM-071). Later rules may touch parts of these. This session did not re-check the matrix row by row.
- Also listed then as not covered: IPv6 `localhost` resolution (CM-025), ECONNRESET timing (CM-026), APM context propagation (CM-070), `@types/node` alignment (CM-006), and Jenkins, GitLab, Kubernetes and Helm version pins (CM-005, `docs/OPEN-ITEMS.md` item 14).
- Types. OpenRewrite can use type information; NEXUS reads one file at a time (D10), so type-gated rewrites such as `new Buffer(x)` stay detect-only.
- Reach. Both tools have a wider recipe base for non-Node languages. NEXUS is Node only.
- Experience. NEXUS has run on synthetic fixtures and the five service fixtures only, never on a real bank service.

That is the difference that matters here: NEXUS will not rewrite a service until the version plan, the findings, and a clean tree are in front of a person.