# CLAUDE.md: NEXUS repository

<!--
Maintainer notes (block HTML comments are stripped before Claude sees the file; source: memory page).
- This file is installed at the NEXUS repo root as CLAUDE.md (T31). This copy under ops/ is the template; keep the two in step (test/ops-kit.test.ts checks that the body is identical).
- Keep it under about 200 lines. Do not add rules that contradict AGENTS.md.
- When nexus/.cursor/rules/*.mdc change, re-check the "restated rules" below. Claude Code does not read them.
- Sources for every Claude Code behaviour mentioned here: ../CONFIRMED-FACTS.md
-->

@AGENTS.md

The line above imports `AGENTS.md`. Claude Code reads `AGENTS.md` on its own only when no `CLAUDE.md` exists,
so the import is what makes the NEXUS rules, task order and commands visible to you. Everything in `AGENTS.md`
applies. This file only adds what is specific to Claude Code and restates the rules that live in
`.cursor/rules/`, which Claude Code does not load.

## Where AGENTS.md assumes Cursor and Claude Code behaves differently

1. `AGENTS.md` item 8 says `.cursor/rules/` "always apply". Under Claude Code they are **not loaded**. The security
   and banking rules are therefore restated below. If you need a coding or testing rule, open the file in
   `.cursor/rules/` and read it yourself as plain text. Ignore the Cursor frontmatter (`alwaysApply`, `globs`).
2. This file and `AGENTS.md` are instructions, not enforcement. The enforced limits are in `.claude/settings.json`
   and any hooks. If a tool call is refused, do not look for a way around the refusal. Report it and stop.
3. "No network" in `AGENTS.md` rule 6 is about code you add to NEXUS. It does not describe your own connection to
   the model provider, which the bank configures. You must still not use `curl`, `wget`, `WebFetch`, `WebSearch`,
   `npx`, or any download. The only network command you may run is `npm ci`.

## Security and banking rules (restated; these also appear in AGENTS.md hard rules and in .cursor/rules)

- Never open, print, copy, summarise or paste: `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `.npmrc`,
  anything under a `secrets/` directory, credentials files, SSH or cloud-provider config, or any file that may
  hold customer data. If a task seems to require one, stop and ask.
- Do not try to read a forbidden file by another route (`node -e`, `grep -r`, `git show`, a test that dumps it).
- Reports, logs, commit messages and your replies contain file path plus line number, never source lines and never
  secret values. Test data is synthetic only.
- Never run `git push`, `git pull`, `git fetch`, `git clone`, `git merge`, or anything that contacts a remote.
  Local commits only. Never force anything. Never deploy.
- Never run `npm update`, `npm audit fix`, `npm publish`, `npm install` (with or without a package), or anything that
  rewrites a lockfile. These are denied. If the active task in `docs/TASKS.md` needs one, propose the command and a human runs it.
- Never use `rm -rf` or equivalent. Never touch files outside this repository except the evidence folder named
  below.
- Secrets found by a scan are REPORTED, never edited or removed (decision D2).
- Do not add network calls, telemetry or external services to NEXUS. Do not add a dependency without the
  `docs/DECISIONS.md` line `AGENTS.md` requires.

## Phase 3 commands: what you may run and what only a human runs

This file and `AGENTS.md` are context, not enforcement. The enforcement is `.claude/settings.json` (permission rules, deny first) and the guard hook
`.claude/hooks/guard-bash.mjs`. Both refuse the human-only commands below; a refusal is the answer, not a puzzle (see "Where AGENTS.md assumes Cursor").

- Read-only is the default. NEXUS never writes to a repository unless a human asks with `--write` on a clean git tree, and you never type `--write`.
- Exit codes: 0 means done or nothing to report, 1 means a check or gate was not met (a result, not an error), 2 means a usage error or a refusal. Do not retry a refusal with other flags.
- You may run (read-only; keep output outside the repository with `--out <evidence folder>`): `inventory`, `baseline check`, `compare`, `leap check`,
  `leap validate-catalog`, `deps`, `fleet status|next|gate|history|verify`, `similar`, `suggest`, `memory verify|list|proposals`, `selftest`, `explain`,
  and `upgrade` as a dry run (no `--apply`, `--execute`, `--commit`). `npm ci` is the only command that may use the network.
- Only a human runs: `fleet approve|start|advance|finish|block|unblock|init`, `baseline init|record` (sign-offs), `memory init|signoff|expire|link-proposal`,
  `learn`, `apply`, and any NEXUS command line with `--write`, `--yes`, `--accept-dep`, `--accept-baseline-failure`, `--restart`, `--apply` or `--commit`;
  also `npm install`, `npm config` and `git push`. You may propose the command text. You do not run it, wrap it, script it or put it in a variable.
- Never redirect into, or point `--out` at, the fleet ledger, the memory journal or facts files. Only `nexus fleet`, `nexus learn` and `nexus memory` append there.
- Reports and replies carry file and line only. Never quote source lines, response bodies or secret values.
- Slash commands for these flows are in `.claude/commands/` (`/nexus-session-start`, `/nexus-inventory`, `/nexus-baseline`, `/nexus-plan`, `/nexus-next`,
  `/nexus-leap-check`, `/nexus-compare`, `/nexus-evidence`, `/nexus-review`, `/nexus-selftest`). The read-only reviewer is `nexus-diff-reviewer` in `.claude/agents/`.

## Evidence

- Evidence for a working session goes **outside the repository**, in the folder named by the environment variable
  `NEXUS_EVIDENCE_DIR` (ask the human for the path if it is unset; do not guess one). Examples of evidence: command
  log, `npm run verify` output, scan or detect JSON for fixtures.
- The repository itself only receives what a task requires: source, tests, and the docs `AGENTS.md` names.
- Log every command you run with its exit code. If a command was not run, write "not run" and the reason.

## Working pattern

1. `git status` first. The tree may contain changes by someone else; do not revert or reformat them, and do not
   stage files you did not change (`git add <file>`, never `git add -A` or `git add .`).
2. Do the first task in `docs/TASKS.md` not marked DONE. One task per commit. Message form `T07: add fs.constants recipe`.
3. Write failing tests first, then the smallest change.
4. Run `npm run verify`. A task is done only when it prints `VERIFY PASSED`. Paste its last 15 lines into your reply.
   If it fails, fix the cause. Never weaken, skip or delete a test.
5. Never report a stage as passed if it did not run.

## Stop and ask a human when

- A decision is needed that is not in `docs/DECISIONS.md`, or licensing, data-handling or security approval is involved.
- You would need real service code, credentials, a production host, or a command that is denied.
- Two sources disagree about a Node.js behaviour. Do not write an unconfirmed Node.js claim as fact.
- A tool call you expected to be allowed asks for permission. Describe what it wants and why, then wait.

## Verifying this file is loaded (for the human, not for you)

Run `/context` (or `/memory`) in the session and check that both `CLAUDE.md` and `AGENTS.md` appear. If `AGENTS.md`
does not, the `@AGENTS.md` import did not resolve. Check the file name and run directory.
