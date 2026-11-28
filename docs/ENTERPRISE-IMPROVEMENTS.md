# Enterprise improvement list for NEXUS

Purpose: turn the verified base into a stable, enterprise-grade migration platform that can handle any Node.js project.
Hand this file to Cursor together with `AGENTS.md`. Cursor works from `docs/TASKS.md` first (T01 to T15), then from this list, in the wave order in section 9.
Before starting an item, copy it into `docs/TASKS.md` as a new task with its own acceptance checks, then follow `AGENTS.md`.
Priority: **P0** needed before any organisation-wide use; **P1** needed for a stable enterprise release; **P2** valuable later.

## 1. Fix first: known gaps in today's code (from this build and review)
| ID | Gap | Priority | Done when |
|---|---|---|---|
| G1 | `scan` reads only the root `package.json`; monorepo packages and per-package `engines` are missed | P0 | `scan` lists every `package.json` (excluding node_modules), their engines and workspaces; test with a two-package fixture |
| G2 | `util-is-array` does not rewrite `const { isArray } = require('util')` (reported only) | P1 | Either rewritten with tests or documented as report-only in the recipe description (already reported by NX-R009) |
| G3 | Knowledge base has no entries for Node 21, 25, 26; five entries are `second-hand` | P0 | Each promoted or corrected from official changelogs (T15) |
| G4 | Windows and Node 26 have not been run. macOS arm64 with Node v24.22.3 was run on 2026-11-28 | P0 | CI matrix green on Windows and Linux, Node 22 and 24 (workflow exists); results recorded in `docs/VERIFICATION.md` |
| G5 | `nativeHints` is a fixed name list | P1 | Native status derived from lockfile metadata (`hasInstallScript`, prebuilt binary fields) plus the list (T04) |
| G6 | Per-file parsing: no cross-file types | P1 | Optional project-wide mode (E02) |
| G7 | Findings and reports are JSON only | P1 | Markdown report and migration register (T03) |
| G8 | No unified diff or patch export in dry run | P0 | E06 |
| G9 | `pino` and `zod` are installed but unused | P2 | Used by T01 and T02, or removed (record in DECISIONS) |
| G10 | The doc check in `test/docs.test.ts` verifies file paths only, not that every documented command exists | P2 | Command names in docs checked against the CLI |

## 2. Correctness and safety
| ID | Improvement | Priority | Done when |
|---|---|---|---|
| E01 | Workspace and monorepo support across scan, detect, run, deps | P0 | Fixtures for npm workspaces, pnpm and yarn workspaces; per-package reports |
| E02 | Type-aware mode: load the project's real `tsconfig.json` so rules can use types (for example Buffer versus string `.slice`, `fs.truncate` file descriptors, `dirent.path`) | P1 | Opt-in flag; rules that need types are implemented only in this mode and say so in their message |
| E03 | Golden corpus: a pinned set of open-source Node projects (by commit) transformed and checked, with measured false positives and false negatives per rule | P0 | `npm run corpus` prints precision and recall per rule; thresholds enforced in CI |
| E04 | Post-change gate: re-parse every changed file, fail on new syntax errors, and verify the diff touched only expected tokens | P0 | `nexus run --write` aborts and restores files if the gate fails; tests with a deliberately broken recipe |
| E05 | Undo: export a reverse patch and `nexus undo` for the last NEXUS commit | P1 | Tested on a temp repo; works after later unrelated commits when no conflicts |
| E06 | `--diff` unified diff in dry run and `--patch-out <file>` | P0 | Output applies cleanly with `git apply` in a test |
| E07 | Resource safety: per-file timeout, worker threads for large repos, memory cap, progress output, resumable runs | P1 | 5,000-file synthetic repo processed within a stated budget; one pathological file cannot hang a run |
| E08 | Data-driven rules (YAML or JSON) with a schema, versioned with the knowledge base, so analysts add detect rules without code | P1 | Rule files validated by zod; the 11 current rules moved over with identical test results |
| E09 | Fuzz and property tests: idempotency, token-only changes, no crash on arbitrary input | P1 | Property tests in CI |
| E10 | Mutation testing for recipes to prove tests catch bugs | P2 | Mutation score threshold per recipe |

## 3. Knowledge and coverage
| ID | Improvement | Priority | Done when |
|---|---|---|---|
| E11 | Version knowledge for any pair from Node 14 to the current LTS, built from official changelogs and the deprecations page, with every entry sourced | P0 | `plan` has no `majorsWithoutEntries` for supported pairs; each entry cites an official page |
| E12 | Knowledge ingest pipeline: a script that reads the official changelogs, proposes entries, and requires human approval | P1 | New Node releases produce a reviewable proposal; approvals recorded |
| E13 | Dependency compatibility database for common libraries (banking watchlist: DB and MQ clients, HSM, XML signature, SFTP, JOSE, APM agents) plus lockfile analysis (T04) | P0 | Each entry cites the package's own release notes; unknown packages reported as unknown, not as fine |
| E14 | Package manager support: yarn classic and berry, pnpm lockfiles; the `packageManager` field; Corepack awareness | P1 | `deps` and `sbom` work for each lockfile type |
| E15 | Framework packs (Express, NestJS, Fastify, Next.js, LoopBack) with checks specific to each | P2 | Pack interface plus one pack with tests |
| E16 | Infrastructure scanners and propose-only editors: Jenkinsfile, GitHub and GitLab pipelines, Terraform, CloudFormation, Ansible, CodeDeploy appspec, PM2 and systemd units | P1 | Findings for each; proposed patches generated but never auto-applied to infrastructure |
| E17 | OpenRewrite and `@nodejs` codemod adapters: run them in a sandbox with pinned versions and capture their diffs in the same report format | P1 | Adapter is off by default, needs Phase 0 approvals, never runs `mod publish` |
| E18 | Language-adapter architecture so other runtimes could be added later | P2 | Interface documented; Node adapter is the reference |

## 4. Enterprise operations and governance
| ID | Improvement | Priority | Done when |
|---|---|---|---|
| E19 | Policy file: allowed recipes, forbidden commands, required approvals, severity thresholds, enforced by the CLI | P0 | Policy violations exit with a clear error; policy tests |
| E20 | Tamper-evident audit log (hash chain), run ids, signed reports, retention guidance, SIEM-friendly output (T01 first) | P0 | Altering any line breaks verification (`nexus audit verify`) |
| E21 | Approval records: banking-sensitive recipes need a signed approval file that references the change ticket before `--write` | P0 | Refused without a valid approval; test with expired and mismatched approvals |
| E22 | Change-management integration: required ticket id stamped in commits and reports; exports for ServiceNow or Jira; no outbound calls by default | P1 | Ticket id mandatory under policy; export format documented |
| E23 | Secret hygiene: pre-commit and output scanners that block reports containing secret-like strings; secrets are reported, never edited (D2) | P0 | Seeded-secret tests for every command |
| E24 | Supply-chain hygiene for NEXUS itself: pinned dependencies, SBOM of NEXUS, checksums and signatures for releases, license scan, reproducible build, provenance | P0 | Release artifact verifiable offline |
| E25 | Threat model and hardening: never execute target-repo code during analysis; path traversal, symlink, zip-bomb, deep-nesting and huge-file tests | P0 | Written threat model; tests for each case |
| E26 | Sandboxed validation (T11): containers or a locked process; synthetic data only; no network by default | P0 | Documented isolation; refusal when no sandbox is available |
| E27 | Structured logging (pino), stable error codes and an error catalogue, `--verbose`, and `nexus support-bundle` that is redacted by construction | P1 | Every error has a code and a documented fix |
| E28 | Role-based use: read-only mode for auditors, write mode for engineers, enforced by policy | P1 | Policy tests |

## 5. Usability and scale
| ID | Improvement | Priority | Done when |
|---|---|---|---|
| E29 | Guided `nexus migrate` flow: a resumable state machine through the playbook phases, with gates that wait for recorded approvals | P1 | Resume after interruption; refuses to skip a gate |
| E30 | Fleet mode (T12 extended): hundreds of services, ordering by dependency, summary dashboard (HTML), trends | P1 | Portfolio report from a 20-service synthetic set |
| E31 | CI mode and pull-request templates (PR creation behind a flag and an approval; never auto-merge) | P2 | Works with GitHub and Jenkins in a test environment |
| E32 | Windows and VDI hardening matrix: Windows 10, 11, Server; PowerShell 5.1 and 7; cmd; UNC paths; case-insensitive file systems; CRLF and BOM; long paths; antivirus delays; signed bundle | P0 | Matrix results recorded; `docs/VDI-GUIDE.md` corrected from real runs |
| E33 | Performance budget and incremental cache | P2 | Benchmarks in CI |
| E34 | Documentation quality: doc-lint (every command and path in docs exists), runbooks per project type, FAQ, error catalogue | P1 | `test/docs.test.ts` extended; docs reviewed by someone who did not write them |

## 6. Quality and release process
| ID | Improvement | Priority | Done when |
|---|---|---|---|
| E35 | Required CI matrix: Windows, Linux, macOS by Node 22, 24, 26; coverage thresholds; the CLI's JSON output described by published, versioned JSON schemas with contract tests | P0 | Schema change without a version bump fails CI |
| E36 | Release process: changelog, semantic versioning, signed tags, support policy for NEXUS itself | P1 | Documented and exercised once |
| E37 | NEXUS keeps itself current: its own runtime and dependencies are migrated with NEXUS (dogfooding) | P1 | Self-scan in CI; new Node majors added to the matrix within an agreed time |
| E38 | Legal: NEXUS licence, third-party notices, decision on Moderne and OpenRewrite use | P0 | Written approval recorded in `docs/OPEN-ITEMS.md` |

## 7. Working with Cursor and Claude (agent operability)
| ID | Improvement | Priority | Done when |
|---|---|---|---|
| E39 | Agent guardrails as code: pre-commit hook that blocks `--force`, secrets and edits to protected paths (`data/knowledge-base.json` without a source) | P0 | Hook installed by `npm run setup`; tests |
| E40 | Task evaluation harness: golden tasks with expected diffs to score agent output, run when `AGENTS.md`, rules or prompts change | P1 | Score reported in CI |
| E41 | Rules and `AGENTS.md` are versioned and tested (every referenced file exists; every task has acceptance checks) | P1 | Doc test extended (G10) |
| E42 | AI-assisted recipe authoring pipeline: an agent proposes a recipe and fixtures; the corpus (E03) runs automatically; a human approves; nothing is promoted without both | P2 | One recipe produced end to end with a review record |
| E43 | Agent audit trail: every agent session's commands and changes logged and attributable | P1 | Included in the audit log (E20) |

## 8. Operating Cursor on this repository (practical)
1. Open the `nexus` folder in Cursor. Cursor reads `AGENTS.md` and `.cursor/rules/`.
2. Ask: "Do the first task in `docs/TASKS.md` that is not DONE. Follow AGENTS.md. Paste the last 15 lines of `npm run verify`."
3. Review the diff and the verify output yourself before accepting. One task per commit.
4. If the agent claims something works, ask it to show the command and output. If a test was changed, ask why.
5. Do not let the agent skip, delete or loosen tests, run `--force`, or edit `fixtures/` without a stated reason.
6. When an item needs a human decision, it belongs in `docs/OPEN-ITEMS.md`, not guessed.

## 9. Suggested build order
- **Wave 1, make it trustworthy:** G1, G3, G4, T01, T02, T03, T04, T05, E06, E04, E23, E25, E39.
- **Wave 2, make it useful:** T06 to T09, T10, T11 (with E26), E01, E11, E13, E19, E20, E21.
- **Wave 3, make it enterprise:** E03, E24, E32, E35, E38, E22, E27, E28, E12, E14, E16, E17.
- **Wave 4, scale:** T12, T13, E29, E30, E31, E02, E07, E08, E34 to E37, E40 to E43.
- **Later:** E09, E10, E15, E18, E33, E42.
Do not start a wave until the previous wave's items are DONE and `npm run verify` passes on Windows and Linux.
