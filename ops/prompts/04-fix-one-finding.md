# 04 Fix ONE detect finding (per-finding template)

Phase: PLAYBOOK Phases 10 and 12 (manual or agent-assisted lane). Gate: per finding (engineer; domain owner or security where noted).
Run this prompt once per finding. Never batch findings.
Inputs: the filled table below, `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{BRANCH}}`, `{{TICKET}}`.
Preconditions: G1 and G3 done; clean tree on `{{BRANCH}}`; the register row exists and has status `open`.

## The finding card (fill every line; leave nothing for the agent to infer)

| Field | Value |
| --- | --- |
| Register id | `MIG-___` |
| Rule id | `NX-R0__` (from `detect.json`) |
| File and line | `src/____.js:__` |
| What is allowed to change | Exactly this call site, nothing else. (Say it in words: "replace X with Y on that line") |
| What must NOT change | Business logic, other lines, formatting elsewhere, tests, config |
| Replacement source | A link or a NEXUS knowledge-base id (KB-0__) the human has read. If neither exists: **do not fix; mark "confirm"** |
| Is the file near money logic? (amounts, rounding, authorization, transaction order, idempotency) | yes / no. If yes: the domain owner approves before the edit, name: ______ |
| Is it crypto or TLS? | yes / no. If yes: **the agent only drafts the diff; security approves first**; see notes |
| Test required | A test that fails or is inapplicable before and passes after, or an existing test the human names; the test file path: ______ |
| Node used to run the test | old Node `{{FROM_MAJOR}}` first, then 24 (prompt 07 covers 24) |

## Prompt (paste with the card filled in)

```text
Fix exactly one finding in {{SERVICE_NAME}}. Follow CLAUDE.local.md. Branch must be {{BRANCH}}; tree must be clean.

Card:
  Register id: <MIG-___>   Rule: <NX-R0__>   Location: <file>:<line>
  Allowed change: <sentence>
  Must not change: business logic, any other line, formatting elsewhere, tests, config.
  Replacement source: <KB id or URL given by the human>
  Money-adjacent: <yes/no, approval name>    Crypto/TLS: <yes/no, approval name>
  Test: <path or "existing: <command>">

Step 1. Check git status and branch. Stop if not clean or wrong branch.
Step 2. Read ONLY the named file around the named line. Do not read other files except one the human names. In
        {{EVIDENCE_DIR}}/04-findings/<MIG-id>.md write: location, the rule, the replacement source, and the semantic
        difference you expect between old and new call (from the replacement source, not from memory). If you cannot state
        the difference from the source, say "confirm" and stop.
Step 3. If money-adjacent or crypto/TLS is "yes" and no approval name is filled in: write your proposed diff into
        04-findings/<MIG-id>.proposed.diff.md and STOP. Do not edit the file.
Step 4. Otherwise: run the named test on the CURRENT Node first and record the result (it is the "before"). Then make the
        smallest edit that satisfies the card. Run git diff and verify it touches only the allowed line(s).
Step 5. Run the named test again. Run {{NEXUS}} detect {{SERVICE_DIR}} --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl and
        save 04-findings/<MIG-id>.detect-after.json. Confirm the finding is gone and that no NEW finding appeared.
Step 6. If tests pass and the finding is gone: git add <that file> only; git commit -m "<TICKET>: <MIG-id> <rule id>"
        (no source text). Update the register row: status "verified", validation = test command and result, rollbackImpact =
        "revert commit <id>".
        If anything failed: do not commit; git diff > 04-findings/<MIG-id>.failed.diff (outside the repo), then
        "git restore <that file>" ONLY IF I say so. Report and stop.
Never touch tests to make them pass. Never edit another file "while you are there". If you discover another problem,
write it into the register as a new open row and do not fix it.
```

## Expected outputs

`04-findings/<MIG-id>.md` (analysis), `<MIG-id>.detect-after.json`, one commit on `{{BRANCH}}`, an updated register row.
Or `proposed.diff.md` and a stop.

## Stop conditions

- The replacement semantics are not stated by the source the human gave. (Do not use model memory as a source.)
- The test fails before the change on the old Node (baseline problem, not this finding).
- The edit needs more than the named line(s).
- Money-adjacent or crypto/TLS with no approval name.
- After the change a different detect finding appears, or tests fail.
- The agent wants to edit tests, configuration or another file.

## Human must approve

- The card, before pasting (engineer).
- Domain owner for money-adjacent files; security for crypto/TLS (for example `createCipher` replacement: old ciphertext may
  not be readable by a naive `createCipheriv` swap; KB entry and playbook table: PLAYBOOK Phase 5).
- The commit, after running `10-reviewer.md` over it.

## Notes

- Findings with no recipe in the fixtures (for example `url.parse`, `util.isBoolean`, `process.binding`, `new Buffer()`) have
  *replacement choices*, not one correct answer. The human supplies the choice in "Allowed change". The agent never picks.
- Rule ids NX-R001..NX-R011 and their severities are in `nexus/src/detect/rules.ts`; the synthetic fixtures in
  `test/fixtures-services/` show what each looks like, for practice before touching a real service.
