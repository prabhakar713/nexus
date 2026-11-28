# Operator guide: using NEXUS on any project

For engineers, QA and release managers. No coding needed for steps 1 to 5. On a VDI also read `docs/VDI-GUIDE.md`.
Commands are shown as `nexus ...`; run them as `.\nexus.cmd ...` (Windows), `./nexus.sh ...` (Linux/macOS), or `node dist/cli/index.js ...` from a source checkout.

## 1. Before you start (checklist)
- [ ] Approvals in place (`docs/PLAYBOOK.md`, Phase 0) if this is a real migration.
- [ ] `nexus doctor` prints `"ok": true`.
- [ ] The project is cloned in the workspace, git status is clean, and you are on a new branch.
- [ ] Reports go to an evidence folder **outside** the project.
- [ ] No real customer data is used anywhere.

## 2. Look: `scan` (read-only)
`nexus scan <projectDir>` tells you how the project is set up. How to read it:
| Field | Meaning | Action |
|---|---|---|
| `nodeVersions` | Where a Node version is declared (engines.node, .nvmrc, .node-version, .tool-versions, Dockerfile, docker-compose images), with its `kind` | Note every source; production may use a different one |
| `enginesClass` | engines.node as a plain major, a range (its lowest major is used) or unusual | Unusual values (`lts/*`, no lower bound) block `plan --project` |
| `typesNode` | The declared `@types/node` and whether its major is the target | Align it when the service moves |
| `suggestions` | Proposed text for files that pin an old Node version | Suggestions only. `scan` never writes. To apply the plain ones use `nexus bump-runtime` (section 5c) |
| `notScanned` | Kubernetes, Helm, Terraform, CloudFormation, Azure DevOps, Bamboo, TeamCity | NEXUS did not read them. Check them by hand: a Node version pinned there is invisible to NEXUS |
| `fileStatus` | ok, skipped or error for each file the scan parses | An `error` makes the command exit 2 |
| `ci` | Node versions found in GitHub Actions, Jenkinsfile, GitLab CI | These need updating later |
| `processManagers` | PM2 or systemd files; PM2 interpreter path; whether systemd runs node, npm or pm2 and whether nvm is used | A pinned interpreter path will keep running the old Node |
| `nativeHints` | Packages that often contain native code | Check each for target-Node support (playbook Phase 4) |
| `packageManager` | npm, yarn or pnpm, from the lockfile | Plan commands accordingly |
| `moduleType` | `module`, `commonjs` or null | Do not change it as part of the upgrade |
| `generatedDirs` | dist, build or coverage exist | Make sure you migrate source, not build output |
| `warnings` | Missing version declaration, versions that name different majors, no lockfile | Resolve or record each one |

## 3. Detect: `detect` (read-only)
`nexus detect <projectDir>` lists uses of removed or deprecated APIs: file, line, rule id, severity, message. No code is shown.
| Severity | Meaning | What to do |
|---|---|---|
| `must-fix` | Removed in a Node version between your source and target (confirmed on an official page) | Fix before the upgrade; code will fail |
| `requires-testing` | Behaviour or warnings change | Fix or test explicitly |
| `verify` | Deprecated or removed depending on version, not yet confirmed here | Check the Node deprecations page for your target |
| `recommended` | Deprecated, cleaner replacement exists | Fix when convenient |
Use `--fail-on must-fix` in scripts: exit code 1 if any such finding exists. Exit code 2 means an error: read the `errors` list and the per-file `files` list.
Each finding has a **confidence**:
| Confidence | Meaning | What to do |
|---|---|---|
| `SAFE` | NEXUS proved the name is the Node.js API (import, require, const alias, createRequire) | Trust it; a recipe may rewrite it |
| `REVIEW` | Resolved, but a person must decide (for example `new Buffer(x)`: the fix depends on what `x` is) | Decide per site; recipes leave it unchanged |
| `UNPROVEN` | The module or receiver could not be resolved | Look at it by hand |
The report also has a **verdict**:
| Verdict | Meaning |
|---|---|
| `FINDINGS` | At least one resolved finding. Check `complete` too: false means something else was left undecided |
| `CLEAN` | Nothing found, every file read, nothing undecided. This is the only clean result |
| `INCONCLUSIVE` | NEXUS could not rule a problem out: look at `unproven` (file, line, reason) and `skipped`. **This is not a clean result.** Add `--fail-on-inconclusive` to make it exit 1 |
`coverage` shows resolved sites over all candidate sites and the counts by confidence.
Limits: it analyses one file at a time and cannot see types or code inside dependencies. A clean result is **not** proof that the migration is safe.

## 4. Plan: `plan`
The service may be on Node 14, 15, 16, 17, 18, 19, 20, 21, 22, or 23. The supported target is 24. Examples: `nexus plan --from 18 --to 24` and `nexus plan --from 14 --to 24`. Every major in between is evaluated. Look at:
- `entries` and `continuous`: what to test. Each has `classification`, `evidence` (`verified` or `second-hand`) and an `action`.
- `upgrade.supported`: true when the source is 14 through 23 and the target is 24.
- `majorsWithoutEntries`: majors in the range that have no knowledge-base entry. That does not mean "no changes".
- `unresearchedMajors`: majors above the researched range (through 26). NEXUS does not guess.
A plan is still returned when the pair is not a supported upgrade; `upgrade.supported` is then false. It is a checklist, not a guarantee.

**Let NEXUS read the current version:** `nexus plan --project <projectDir>`. It reads every declared Node version (engines.node, .nvmrc, .node-version, .tool-versions, Dockerfile, docker-compose, CI) and builds one rung per major from the current one to 24. A range such as `>=16` or `^18 || ^20` uses its lowest major. Look at `status`:
| Status | Meaning | Exit |
|---|---|---|
| `ok` | Current major known (14 to 23); `rungs`, `kbEntries`, `detectRules` are filled | 0 |
| `already-target` | Every declared version is 24 | 0 |
| `unknown` | No version is declared where NEXUS reads | 2 |
| `ambiguous` | Some value cannot be resolved (`lts/*`, `latest`, a variable, `*`, text that is not a version). Pin a major and run again | 2 |
| `unsupported` | Lowest declared major below 14 or above 24 | 2 |
If sources disagree the lowest major is used and `warnings` says so.

## 5. Fix: `recipes` and `run`
`nexus recipes` lists what can be changed automatically: `nexus.util-is-array`, `nexus.import-assertions-to-attributes`, `nexus.fs-access-constants`, `nexus.util-extend`, `nexus.slowbuffer`, `nexus.util-is-buffer`, `nexus.util-is-typeof`.
1. Dry run: `nexus run <projectDir> --recipe nexus.util-is-array`. Nothing is written. Add `--diff` to include a patch in the JSON, or `--patch-out <file>` to write a patch `git apply` can apply.
2. Write: add `--write`. Requires a git repository with a clean tree. Never use `--force` unless you have a backup. Optional: `--branch <name> --commit` creates that branch and commits only the changed files. NEXUS never pushes.
3. Review the diff, run the project's tests on the old and new Node, and keep the commit local.

Only `SAFE` sites are rewritten. The report's `sites` list shows every place a recipe looked at, with `confidence`, line range and `action` (`edit` or `left-unchanged`). Fix the `REVIEW` ones by hand. Every write is verified: after writing, NEXUS re-reads the file and checks the bytes outside the edit are unchanged and the file still parses. If anything fails, every file written in the run is put back, the report says `rolledBack: true`, and the exit code is 2.

**For a pipeline or an approval step, plan then apply:**
1. Clean git tree, then `nexus run <projectDir> --recipe nexus.util-is-array --plan-out <planFile>`. The plan file must be outside the project. It lists files, line ranges, recipe ids, hashes and git HEAD, and no source text.
2. A reviewer looks at the plan (and a `--diff` of the same run).
3. `nexus apply <projectDir> --plan <planFile>`. It refuses (exit 2, nothing written) if git HEAD moved, the tree is dirty, any file changed, the plan file was edited, NEXUS or the recipe set differs, or the edits it computes now are not exactly the planned ones. After `apply` the tree is dirty, so a plan cannot be applied twice.
To fail a CI job when a recipe still has work to do: `nexus run <projectDir> --recipe nexus.util-is-array --check` exits 1 if any edit would be made, and writes nothing.
Removed crypto APIs, TLS material and dependency upgrades stay manual. `nexus deps`, `nexus certs` and `nexus report` are read-only inventories. See `docs/WHY-NEXUS.md`.

## 5a. Tables and studies across services
`nexus report <dir> --from 18 --to 24 --out <evidenceDir> --format jsonl` writes `findings.jsonl` (or `--format csv` writes `findings.csv`) with fixed columns: `id, kbId, ruleId, severity, confidence, file, line, status`. No code, no messages. The default (no `--format`) is unchanged: `report.json` and `report.md`.
`nexus study <evidenceRoot>` counts findings by rule, severity and confidence across the service folders inside `evidenceRoot` (as written by `migrate-all` or by `report --format jsonl`). Its output has no file names and no lines.

## 5b. Exit codes and `--quiet`
0 success. 1 findings at or above `--fail-on`, or `--check` would change files (also `--fail-on-inconclusive`, and a failed `validate` stage). 2 usage or runtime error, a refused write or `apply`, a rolled-back write, or any per-file error. If both apply, 2 wins. Every command that reads files lists a status for each (`ok`, `skipped`, `error`) in its JSON. `--quiet` (or `-q`) hides only the `info` banner and the informational notes on stderr. Results, errors and exit codes are the same with or without it.

## 5c. Node version in project files: `bump-runtime` (opt-in)
`nexus bump-runtime <projectDir>` is a dry run that lists, per file, which plain Node version literal it would change to 24 (Dockerfile `FROM node:<major>`, `.nvmrc`, `.node-version`, `.tool-versions`, `engines.node`, GitHub Actions `setup-node`). `--write` needs a clean git tree. `--check` exits 1 if anything would change. Read the `sites` list: a `REVIEW` site (a digest, a variable, an exact version, a matrix list, a complex range) is left unchanged and is yours to edit. Exact versions are rewritten only with `--pin 24.x.y`, the release your change board approved. For an image change read the note about glibc and alpine: the new tag must exist in the bank's registry, and no image has been built from the result by NEXUS. Review the diff like any other.

## 5d. Dependencies: `deps` and the compatibility database
`nexus deps <projectDir> --target 24` reads `package-lock.json` (npm only, an assumption in `docs/OPEN-ITEMS.md` item 21). Besides the engines and install-script lists it gives a `compat` section: a verdict for each locked package. How to read the verdicts, the age of the data and the options (`--compat-file`, `--strict`, `--fail-on`) are in `docs/DEPENDENCY-COMPAT.md`. Rules of thumb: `blocker` and `replace` stop the migration until someone decides; `upgrade` names a version; `verify` and `unknown-package` mean "test it", not "fine"; private packages from the bank's own registry will always be `unknown-package`; if the report says the database is old, ask for a newer file before relying on it.

## 5e. Windows VDI with the Claude CLI or the VS Code extension, one service at a time
The kit is in `ops/` (in the portable bundle too). Start with `ops/README.md`. The short version:
1. Copy the portable bundle and one service into the VDI workspace. One service per session, never two.
2. `nexus doctor`, then follow the runbook for the service's Node major in `ops/runbooks/` (for example `ops/runbooks/18-to-24.md`). The prompts for each phase are in `ops/prompts/`.
3. Use the settings example and the two hooks in `ops/claude-setup/` so that shell commands that push, fetch from the network or read secret files are blocked. `CLAUDE.md` is at the repository root and imports `AGENTS.md`.
4. Assumptions: the packages come from the bank's in-house npm registry (LEAP), whose offline catalog NEXUS cannot see; the Claude Code installation on the VDI is administered by someone else. The hooks and the Windows settings were not run on Windows (`docs/OPEN-ITEMS.md` items 22, 23, 26).
5. Evidence goes to a folder outside the service. Anything not run is written as not run.

## 6. Different kinds of project
| Project | How to use NEXUS today | Limitation |
|---|---|---|
| Plain JavaScript service | All commands work | None known |
| TypeScript service | All commands work; scans `.ts`, `.tsx`, `.mts`, `.cts` | No cross-file type information |
| Monorepo or workspaces | `detect` and `run` walk the whole tree. `scan` reads only the root `package.json`, so per-package `engines` are missed | Scan each package folder separately until improvement E01 is built |
| ESM or CommonJS | Both are understood (import, require) | Dynamic requires with computed names are not seen |
| Yarn or pnpm | `scan` reports the lockfile type | Dependency analysis supports npm lockfiles only. A `package-lock.json` of lockfileVersion 1 is read read-only and reported as `partial: true` with a `missing` list (no engines, install-script or peer data); the unknown stays unknown |
| Docker or EC2 deployed | Dockerfile `FROM node:` lines, PM2 and systemd files are found | Cannot see what a live host runs |
| Serverless, Lambda | Dockerfile and CI are read; runtime selection in cloud config is not | Check provider config by hand |
| Not Node (Java, .NET, Python) | Not supported | Out of scope |

## 7. Before you hand over
- [ ] Evidence folder has scan, detect and plan output; nothing contains source code or secrets.
- [ ] Every finding has an owner and a lane (playbook Phase 8).
- [ ] Anything near money logic has domain-owner approval recorded.
- [ ] Stages that were not run are written as **not run**.
- [ ] Nothing was pushed or deployed by NEXUS (it cannot).

## 8. What NEXUS does not do
It does not deploy, push or merge. It does not edit secrets, dependency versions or lockfiles. The only way it edits the files `scan` makes suggestions about is the opt-in `bump-runtime` (plain literals, dry run first); `@types/node` is never edited. `nexus validate` can run install, lint, test and build only when you pass `--execute`, and only in a sandbox with synthetic data; without that flag every stage is not run. It does not call the internet except `npm ci` during an executed validate. It does not replace human review, QA, security approval or the bank's change process.

## 9. Developer Experience & Reporting Helpers
- **File-by-file terminal view:** pass `--format pretty` to `nexus detect` or `nexus run`.
- **Interactive HTML & Compare views:** run `nexus report <dir> --from 14 --to 24 --out <evidenceDir> --format full-html`, or `nexus compare-report --before <old.json> --after <new.json> --out <evidenceDir>`.
- **Characterization test generation:** run `nexus test-gen <dir> --out <testDir> --format pretty` to generate API/export characterization tests before upgrading.
- **Guided REVIEW fixer:** run `nexus fix <dir> --interactive --write` to step through `REVIEW` sites (`new Buffer`, `util.isError`, `fs.truncate(fd)`).
- **Fleet & Executive dashboards:** run `nexus fleet report --fleet <fleetDir> --out <dashDir>` to generate `fleet.html` and `executive.html`.
