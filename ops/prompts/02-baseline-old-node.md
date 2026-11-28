# 02 Baseline tests on the OLD Node (before any change)

Phase: PLAYBOOK Phase 6. Gate: G1 (QA approves the baseline).
Inputs: `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{FROM_MAJOR}}`, and the human's decisions below.
Preconditions: G2 approved; **no recipe or edit has been applied**; the working tree is clean.

## Human decisions (write them in the prompt, do not leave them to the agent)

| Decision | Your answer |
| --- | --- |
| Which scripts exist and are safe to run here (`test`, `lint`, `build`; others?) | |
| Do the tests touch real endpoints, databases or credentials? (If yes: **stop**, use a sandbox first) | |
| Install with `npm ci` (runs dependency install scripts) or `npm ci --ignore-scripts`? | |
| Is the Node in this terminal exactly the service's current major? Confirm with `node --version`. | |
| Registry reachable? (`npm ci` needs the approved registry) | |

## Prompt (paste)

```text
Baseline on the OLD Node for {{SERVICE_NAME}}. Node in this terminal must be major {{FROM_MAJOR}}. No source changes in this
phase. You may write only into {{EVIDENCE_DIR}}/02-baseline-old-node/. Follow CLAUDE.local.md.

My decisions: scripts to run = <list>. Install command = <npm ci | npm ci --ignore-scripts>. Tests are safe to run
here: <yes, because ...>.

Step 1. git status (must be clean, branch {{BRANCH}}) ; node --version (major must be {{FROM_MAJOR}}) ; npm --version.
        If any of these is off, stop and tell me.
Step 2. Run the install command I chose. Save the output to 02-baseline-old-node/install.log.
Step 3. For each script in my list, in this order (lint, build, test; only those I listed), run it. For each:
        save full output to 02-baseline-old-node/<script>.log; record command, exit code and duration in commands.csv.
        If a script I listed does not exist in package.json, record it as "not run: script absent".
        Run test a SECOND time if the first run failed, to record whether the failure repeats. Do not retry more than once.
Step 4. Write 02-baseline-old-node/baseline-results.md with a table: script, command, exit code, tests passed/failed/skipped
        if the output states them, duration, "not run" reason where it applies.
        Add a "Warnings" section: list every Node warning CODE in the logs (for example DEP0xxx), how many times it
        appeared, and the file and line shown in the warning's stack if one is shown. Say whether the line is in the
        service or under node_modules, from the path only. Do not copy log lines or code.
Step 5. If the test output shows no tests ran, say so plainly: "no automated tests ran". Do not write or add tests.

Do not edit any file in the repository. Do not touch package.json, the lockfile or tests. Do not fix failing tests.
Stop after Step 5 and wait for approval. Report: what ran, exit codes, pass/fail counts, repeat-failure result.
```

## Expected outputs

`install.log`, `lint.log`, `build.log`, `test.log` (as applicable), `baseline-results.md`, appended `commands.csv`
rows. No change in `git status`.

## Stop conditions

- Tests need credentials, a production endpoint or real data.
- Install fails (registry, proxy, certificate): record and stop; do not change `.npmrc` or registry settings.
- Tests fail on the old Node: record; do **not** repair; ask the human (a failing baseline changes the plan).
- `git status` is no longer clean after the runs (a test wrote files): record which paths, then stop.
- No tests exist: record; PLAYBOOK says adding tests on the old Node is then the first migration task, which is a human decision.

## Human must approve (G1)

QA reads `baseline-results.md` and either accepts the baseline or says what must be added or fixed first. Performance
baselines (latency, throughput, memory) and banking scenarios (PLAYBOOK Phase 6) are not run by this prompt: record who runs them.

## Notes

- `npm ci` with scripts may build native addons for the OLD Node. Keep the same `node_modules` choice for the Node 24
  run (prompt 07), or record the difference.
- Optional human-run variants the playbook lists: `NODE_OPTIONS=--trace-warnings`, `--throw-deprecation`,
  `--pending-deprecation`. Setting `NODE_OPTIONS` in a command is not covered by the allow rules; run these yourself.
