# Per-service evidence folder layout (DRAFT)

One folder per service, **outside the repository** (same convention as the NEXUS VDI guide: `C:\w\evidence\<service>\`).
Never inside the repo: it could be committed by accident. Everything here is evidence of what ran, not a place for source code.
Exceptions that contain source are marked `SOURCE` and must not leave the VDI.

```text
<EVIDENCE_DIR>/                       e.g. C:\w\evidence\payments-api
  README.md                           service name, ticket, branch, Node from->to, owner, date opened
  commands.csv                        one row per command run (header below)
  nexus-audit.jsonl                   NEXUS's own run lines (--audit-log / NEXUS_AUDIT_LOG)
  claude-tool-audit.jsonl             optional: hooks/audit-log.mjs (tool calls; no exit codes)
  claude-config/                      exact CLAUDE.local.md, settings*.json, hooks and Claude Code version used
  00-intake/
    change-ticket.md                  from templates/change-ticket.md
    session-start.md                  prompt 00 output
    environment.md                    OS, Node/npm versions, registry (name only), approvals for AI data handling
  01-discovery/
    doctor.json  scan.json  detect.json  plan.json  deps.json  certs.json
    sbom-before.json
    report/report.json  report/report.md
    discovery-summary.md  questions-for-humans.md
  02-baseline-old-node/
    install.log  lint.log  build.log  test.log      logs may contain data: keep on the VDI
    baseline-results.md
  03-recipes/
    recipes.json
    <recipe-id>.dryrun.json  <recipe-id>.patch (SOURCE)  <recipe-id>.review.md  <recipe-id>.applied.md
    recipe-plan.md  detect-after-recipes.json
  04-findings/
    finding-register.csv              header in templates/finding-register.csv
    <MIG-id>.md  <MIG-id>.detect-after.json  <MIG-id>.proposed.diff.md (SOURCE)  <MIG-id>.failed.diff (SOURCE)
  05-dependencies/
    <group>/plan.md  install.log  lockfile-diff-review.md  deps-after.json  sbom-after.json  test-results.md
  06-certs/
    certs.json  inventory.csv  review.md
  07-validate-node24/
    nexus-validate/ (if option 1)  *.log  validation-results.md  detect-final.json
  08-evidence-summary/
    summary.md                        the only file normally shared outside; see what-may-leave-the-vdi.md
  09-rollback/
    rollback-facts.md  rollback-plan.md  rehearsal-checklist.md  rollback-record.md  open-questions.md
  diff-review/
    review-<UTC date-time>.md         prompt 10 output, one per review
  approvals/
    G0-intake.md  G1-baseline.md  G2-plan.md  G3-<recipe-id>.md  G4-<group>.md  G5-certs.md  G6-validation.md  G7-rollback.md
    (each from templates/approval-record.md)
  status/
    YYYY-MM-DD.md                     daily status (templates/daily-status-report.md)
```

The brief's names map as follows: `scan.json`, `detect.json`, `plan.json` -> `01-discovery/`; baseline results -> `02-baseline-old-node/`;
diff review notes -> `diff-review/`; approvals -> `approvals/`; rollback -> `09-rollback/`.

## commands.csv header

```csv
utc_time,working_dir,command,exit_code,log_file,run_by,notes
```

`run_by` is `agent` or the engineer's name. `exit_code` is the number the shell reported; leave empty and write "not captured" in `notes` if it
was not. Rule: a stage counts as "ran" only if a log or JSON file and a `commands.csv` row exist.

## Permissions needed

Claude Code writes into this folder only if it is added as a working directory (`claude --add-dir <EVIDENCE_DIR>`; CONFIRMED-FACTS B13)
and the engineer approves the edit prompts. The kit's settings block writes elsewhere outside the repo.

## Housekeeping

- Keep the folder for the retention period the bank sets for change evidence (ask records management; not decided here).
- Do not store secrets, key material, `.env` content, real data, or full customer-bearing logs. If a log contains data, mark it in `README.md` and keep it on the VDI.
- The folder, not the chat transcript, is the record. Local Claude transcripts are plaintext under the user profile and expire (default 30 days; kit sets 7).
