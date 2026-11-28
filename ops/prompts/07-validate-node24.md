# 07 Validate on Node 24

Phase: PLAYBOOK Phases 13 to 15. Gate: G6 (engineer and reviewer; QA, security and performance owners for their parts).
Inputs: `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{NEXUS}}`, `{{BRANCH}}`, `{{FROM_MAJOR}}`, path to a Node 24 binary (`NODE24_BIN`).
Preconditions: baseline (02) approved; the changes you want to validate are committed on `{{BRANCH}}`; the tests are safe to run (synthetic data, no production endpoints).

The human switches the terminal to Node 24 (PATH or the VDI guide's second portable Node) **before** this prompt and confirms `node --version`
shows 24. The agent never switches Node versions.

## Choose how tests run (record the choice)

- **Option 1: NEXUS `validate`.** `{{NEXUS}} validate <dir> --node 24 --provider path --node-bin <NODE24_BIN> --execute --out <evidence>/07-validate-node24`.
  Runs install, lint, test and build with `npm ci --ignore-scripts` by default and writes evidence outside the repo. `--execute` runs the service's code
  (NEXUS prints a warning). `--provider docker` is also supported by the CLI; whether the VDI has Docker is OPEN-QUESTIONS. Without `--execute` every stage is "not run".
  The allow rules treat `validate` as **ask**: you approve each run.
- **Option 2: the same npm commands as the baseline,** on Node 24, so the comparison is like for like.

## Prompt (paste)

```text
Validate {{SERVICE_NAME}} on Node 24. The terminal's node must report major 24: check with node --version and stop if not.
No source changes in this prompt. Write only into {{EVIDENCE_DIR}}/07-validate-node24/. Follow CLAUDE.local.md.
Tests are safe to run here: <yes, because ...>. Test method: <Option 1 | Option 2>. Install flag: <same as baseline>.

Step 1. git status (clean) ; git log --oneline <base>..HEAD (list the commits being validated: ids and subjects only).
Step 2. Run the tests per my chosen option. For every command: log file in 07-validate-node24/, a commands.csv row with exit code.
        Option 1: {{NEXUS}} validate {{SERVICE_DIR}} --node 24 --provider path --node-bin <NODE24_BIN> --execute --out {{EVIDENCE_DIR}}/07-validate-node24/nexus-validate --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl
        Option 2: <install command> ; then each script from the baseline in the same order.
Step 3. Write 07-validate-node24/validation-results.md:
        a) table: script, Node 24 exit code, counts passed/failed/skipped, duration - and next to it the baseline values from
           02-baseline-old-node/baseline-results.md and whether they differ
        b) Warnings under Node 24: every warning CODE, count, and file:line of the first stack frame if shown (path only; say whether
           in service code or under node_modules). Compare with the baseline warnings. New codes are listed as NEW.
        c) For each failing test: test name only, and the first error message with any value removed. Hypothesis about the cause, labelled as a
           hypothesis. If a failure matches a register row (same file/line or rule), say which MIG id.
        d) A "Not run" section. At minimum list, as "not run by this prompt: owner needed": startup/readiness/liveness, config loading,
           DB and broker connectivity, TLS to each integration, APM agent start, graceful shutdown, banking regression comparison on
           synthetic data, load/soak test, deeply nested payload test, SCA/SAST. Fill rows only from results a human gives me.
Step 4. Run {{NEXUS}} detect {{SERVICE_DIR}} --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl and save 07-validate-node24/detect-final.json. List remaining
        findings (rule id, file, line) and compare with the register.
Never edit the repository. Never say "passed" for something you did not run. If I give you results from a manual run, record them as
"reported by <name>, not run by the agent".
Stop after Step 4.
```

## Expected outputs

`07-validate-node24/` with logs, `validation-results.md`, `detect-final.json`, and (Option 1) the NEXUS validate evidence.

## Stop conditions

- `node --version` is not 24.
- Install fails on Node 24 (native addon rebuild, engines, missing prebuilt binary): record package name and error class; do not
  modify the dependency set (go to prompt 05 instead).
- Tests need real endpoints or credentials.
- The tree changes during the run (a test wrote files): list paths and stop.
- Any request to edit code to make a test pass: refuse, report.

## Human must approve (G6)

The engineer and an independent reviewer read `validation-results.md`; QA approves behaviour comparison; security approves TLS/crypto
items; performance owner approves load results (not produced here).

## Notes

- A green unit-test run on Node 24 does not show the runtime behaviours the PLAYBOOK lists (keep-alive, graceful shutdown, ALS context,
  locale formatting, TLS). Those need people and a real test environment.
- `NODE_OPTIONS=--throw-deprecation` and `--pending-deprecation` are PLAYBOOK suggestions; run them yourself and give the agent the results.
