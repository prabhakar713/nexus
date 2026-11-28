# NEXUS

NEXUS is an in-house migration engine for Node.js banking microservices. It reads a service, plans the move to Node.js 24, rewrites only the changes it can prove are safe, and leaves an evidence trail. It does not deploy, push, or merge.

A service may start on Node.js 14, 15, 16, 17, 18, 19, 20, 21, 22, or 23. The target is always 24. `nexus plan` evaluates every major in between, so a service on 14 is planned as 14 → 15 → … → 24, and a service on 18 is planned as 18 → 19 → … → 24. More than one hundred services are upgraded one at a time: the next service starts only after the previous one is finished.

This README describes the tree as of 28 November 2026. `npm run verify` on this tree printed `VERIFY PASSED`: 130 test files, 3,662 passed, 33 skipped (macOS arm64, Node.js v24.22.3). Windows, Docker, a real bank service, and the LEAP registry have not been run.

## Architecture

One developer, one service, one engine. NEXUS stays on the machine. Evidence is written outside the service repository.

![NEXUS architecture: VS Code and Claude on the left, the engine in the centre, evidence on the right, and the path from Node 14 to Node 24 along the bottom](docs/images/nexus-architecture.jpg)

```mermaid
flowchart LR
  dev["Developer<br/>VS Code and Claude"] --> scan["scan and inventory"]
  scan --> detect["detect"]
  detect --> plan["plan every major"]
  plan --> run["dry run"]
  run --> apply["apply only SAFE edits"]
  apply --> verify["verify and roll back on failure"]
  verify --> evidence["evidence outside the repo"]
```

A service on Node 14 does not jump straight to 24. Each hop is planned, reviewed, and can be resumed.

![The version path lighting up from Node 14 to Node 24, one major at a time](docs/images/version-path.gif)

```mermaid
flowchart LR
  n14["14"] --> n16["16"] --> n18["18"] --> n20["20"] --> n22["22"] --> n24["24"]
```

```mermaid
flowchart TD
  site["A finding, file and line only"] --> safe["SAFE: a recipe may write it"]
  site --> review["REVIEW: a person decides"]
  site --> unproven["UNPROVEN: reported, never written"]
  safe --> verdict["CLEAN, FINDINGS, or INCONCLUSIVE"]
  review --> verdict
  unproven --> verdict
```

## What it does

NEXUS is dry-run by default. A write needs `--write` and a clean git tree. Every finding is a file and a line. Source text and secrets are not printed. Each finding is labelled:

- **SAFE.** A recipe may rewrite this site.
- **REVIEW.** A person decides. NEXUS can print a proposal. It does not apply it unless you accept that one proposal.
- **UNPROVEN.** NEXUS cannot show the change is safe. It is reported, never rewritten.

A result is **CLEAN**, **FINDINGS**, or **INCONCLUSIVE**. INCONCLUSIVE is used when a file was skipped, a site is unproven, or coverage is incomplete. NEXUS does not call that CLEAN. A missing folder, or a folder with no source file and no configuration file, is not CLEAN either: `detect` and `report` exit 2 and print no clean verdict. Exit codes are 0 for success, 1 for findings or a failed check, and 2 for a usage error, a runtime error, or a refused write.

After a write, NEXUS reads the file back, checks that bytes outside the edit are unchanged, and checks that the file still parses. If that fails, every file written in the run is restored.

## What a developer runs

On a Windows VDI the developer uses VS Code, with the Claude CLI or the Claude extension beside it. NEXUS stays on the machine. It does not upload source.

```
node dist/cli/index.js doctor --project <service>
node dist/cli/index.js upgrade --project <service>          # dry run of the next hop
node dist/cli/index.js init --project <service>             # VS Code tasks; --claude adds the Claude command file
```

`upgrade` walks one hop (for example 18 → 20), then stops for review. `--apply --execute --commit` is the opt-in that writes, runs the service checks, and commits locally. It never pushes. A 14 → 24 upgrade is several hops. A state file lets a stopped run resume.

The same work, command by command:

| Command | What it does |
|---|---|
| `doctor` | Checks Node, git, npm, the temp folder, and the parser. With `--project`, checks one service. Prints names and yes or no, never secret values. |
| `scan <dir>` | Reads `engines`, `.nvmrc`, Dockerfiles, CI files, and Node version pins. Read-only. |
| `inventory <dir>` | Lists HTTP routes, jobs, messaging entry points, and library exports. File and line only. |
| `detect <dir>` | Finds removed and deprecated Node APIs. 60 rules, NX-R001 to NX-R060. |
| `plan --project <dir>` | Reads the service's Node version and prints one rung per major up to 24, with the knowledge-base entries and rules for each rung. |
| `recipes` | Lists code recipes and config recipes. |
| `run <dir>` | Applies recipes. Dry run unless `--write`. `--plan-out` writes a plan with hashes and no source. `--check` exits 1 if edits would be made and writes nothing. |
| `apply <dir>` | Applies a saved plan. Refuses if HEAD, the tree, a file hash, or the recomputed edit has changed. |
| `suggest` | Prints REVIEW proposals (`url.parse`, `new Buffer`, `createCipher`, and others). Writes nothing unless `--accept <id>` is given for exactly one proposal. |
| `bump-runtime <dir>` | Opt-in. Moves plain Node version literals in Dockerfiles, `.nvmrc`, `.node-version`, `.tool-versions`, `engines`, and GitHub `setup-node` to 24. Does not touch image digests. |
| `deps <dir>` | Reads `package-lock.json` (including lockfile version 1) and matches it to the 200-package compatibility database. Unknown packages stay unproven. |
| `leap check <dir>` | Compares the lockfile with an offline LEAP catalog export. Does not call a registry and does not read `.npmrc` contents. |
| `certs <dir>` | Lists certificate and key files by path, type, and size. Does not print key material. |
| `baseline init\|record\|check` | Stores evidence that the service behaved correctly on the old Node. Your harness replays the scenarios. NEXUS checks the evidence files. |
| `compare <old> <new>` | Compares scenario results from the old Node and from Node 24. |
| `validate <dir>` | Installs with scripts ignored and runs the project's tests. |
| `report [dir]` | Writes `report.json` and `report.md` outside the repo. Also CSV and JSONL. |
| `study <evidence>` | Counts findings by rule, severity, and confidence across services. |
| `migrate-all` | Runs scan, detect, recipes, and a report for every service in a config file, one after another. |
| `fleet` | Sequential fleet ledger: init, status, next, start, finish. One service at a time. A blocked service keeps the slot. |
| `memory` | Governed learning from finished services (`suggest`, `similar`, and the steward commands). |
| `sbom <dir>` | Writes a minimal CycloneDX 1.5 inventory from the lockfile. |
| `selftest` | Checks the NEXUS install itself. No network and no npm. |
| `explain <topic>` | Explains an error code, a rule, a recipe, or a version path. |
| `config validate <file>` | Checks `nexus.config.yaml`. |

## What it will and will not rewrite

Code recipes rewrite a site only when the match is binding-aware (the name really comes from Node, not from a local variable) and the rewrite is idempotent and behaviour-preserving. Config recipes are opt-in through `bump-runtime`. Suggest-only items are printed for a person.

Examples of safe rewrites: `util.isArray`, `util.isBuffer`, other `util.is*` checks when the operand has no side effects, `new SlowBuffer`, `util._extend` on the safe subset, `fs` access constants, import assertions to import attributes, `Buffer` from a string or array literal, `dirent.path`, and `fs.truncate` called with a file descriptor.

NEXUS does not copy known-unsafe rewrites from other tools. In particular it does not rewrite `util.is*` without parentheses, `url.parse` on a relative URL, or `crypto.createCipher` into `createCipheriv` (that cannot read old ciphertext). Those stay REVIEW or detect-only.

## Safety model

- Dry run by default. `--write` needs a clean git tree.
- Plan, then apply. Apply refuses if anything changed since the plan.
- Rollback if a written file fails the read-back checks.
- Findings, reports, the audit log, and the plan file contain file and line, not source text.
- Evidence is written outside the service repository.
- Recipes and detect rules are not allowed to write files, open the network, or spawn processes. A test enforces that.
- NEXUS never pushes, merges, or deploys.
- Packages for the services come from LEAP, the bank's allowlist. NEXUS reads an offline catalog export. It does not download from the public npm registry during a migration.

## Layout

```
src/cli        commands
src/scanner    read-only configuration scan
src/detect     removed and deprecated API rules
src/inventory  routes, jobs, exports
src/kb         knowledge base loader
src/recipes    code recipes, config recipes, suggest-only proposals
src/core       runner, plan/apply, git safety, lockfile, confidence, fleet, memory
src/commands   report, deps, certs, validate, sbom, and the rest
data/          knowledge-base.json (116 entries), dependency-compat.json (200 packages)
ops/           Claude Code kit: hooks, prompts, runbooks
docs/          specification, tasks, decisions, operator guide
test/          vitest tests and synthetic services
fixtures/      a small sample service
```

Deeper documents: `docs/SPEC.md`, `docs/OPERATOR-GUIDE.md`, `docs/PLAYBOOK.md`, `docs/WHY-NEXUS.md`, `docs/TASKS.md`, `docs/DECISIONS.md`, `docs/OPEN-ITEMS.md`, `AGENTS.md`.

## Install and check

NEXUS itself needs Node.js 22.12 or newer. The services it migrates may be older.

```
npm ci
npm run verify
node dist/cli/index.js doctor
node dist/cli/index.js scan fixtures/sample-service
node dist/cli/index.js plan --from 14 --to 24
node dist/cli/index.js run fixtures/sample-service --recipe nexus.util-is-array
```

`npm run verify` must print `VERIFY PASSED`. On a machine with no registry access: `npm run build && npm run bundle`, then `docs/VDI-GUIDE.md`.

## What is not finished

- The security review is still running. Its fixes are not all in this tree yet.
- Reports with clickable file links, the fleet dashboard, and cross-repo ordering (shared libraries first) are designed and not all built.
- A rehearsal on a synthetic Node 14 payments service improved the Node 24 test result from 123 passing to 131 passing. Four scenarios still fail. That was a mid-build rehearsal, not the acceptance run.
- Not run here: Windows VDI, Docker, a real bank service, LEAP, and Claude Code inside VS Code.
- Assumptions, recorded in `docs/OPEN-ITEMS.md`: the package manager is npm, and LEAP is used through an offline catalog export.
