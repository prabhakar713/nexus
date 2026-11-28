# 08 Evidence summary (no source code)

Phase: PLAYBOOK Phase 18 (certification input). Gate: the service owner certifies; this prompt only assembles the pack.
Inputs: `{{EVIDENCE_DIR}}` (complete as far as the work went), `{{SERVICE_NAME}}`, `{{TICKET}}`, `{{BRANCH}}`.
Preconditions: the evidence folder follows `templates/evidence-folder-layout.md`; approvals are filed in `approvals/`.

The summary is the one file most likely to be shared outside the VDI. It therefore contains **only**: counts, rule ids, register ids,
file paths with line numbers, command lines, exit codes, commit ids and subjects, names of people and roles, and the word "not run".
No source lines, no log lines, no patch contents, no package-internal paths beyond names, no hostnames or registry URLs unless the
bank's rule allows them (`templates/what-may-leave-the-vdi.md`).

## Prompt (paste)

```text
Write the evidence summary for {{SERVICE_NAME}} ({{TICKET}}). Read only files inside {{EVIDENCE_DIR}} and run only git log and
git diff --stat in the repo. Do not read source files. Write only {{EVIDENCE_DIR}}/08-evidence-summary/summary.md.

Sections, in this order. Every statement points to an evidence file by relative path. If there is no file, write "no evidence".
1. Identity: service, ticket, branch, Node from -> to, date range of the evidence (first and last timestamp in commands.csv),
   Claude Code version if recorded in 00-intake (else "not recorded"), NEXUS version if nexus-audit.jsonl shows it (else "not recorded").
2. Stage table: for each of: discovery, baseline (old Node), recipes, finding fixes, dependencies, certificate review, Node 24 validation,
   rollback rehearsal: status = ran / partly ran / not run; evidence files; exit codes from commands.csv; who approved (from approvals/).
   "ran" requires a log or JSON file AND a commands.csv row. Otherwise "not run".
3. Findings: counts of register rows by severity and status. Then a table of open and accepted-risk rows: id, rule, file:line, owner, approver.
4. Commits: git log --oneline <base>..HEAD (ids and subjects), and git diff --stat <base>..HEAD (file names and +/- counts only).
5. Dependency changes: per group, package names with from/to versions taken from the lockfile-diff-review files; rollbackImpact per group.
6. Test comparison: baseline versus Node 24 results from the two results files, exactly as recorded; new warnings codes.
7. Not run / not verified: everything listed as "not run" anywhere in the evidence, plus every "confirm" item still open.
8. Approvals present and approvals missing (gate by gate G0-G7, with the file name or "missing").
9. Agent activity: counts from claude-tool-audit.jsonl (tool calls by tool name; number of failures) if the file exists, else "no audit
   file". Do not list commands here.
10. Statement: "This summary was drafted by an AI assistant from the files named above and has not been independently verified. Source: <date>."

After writing, re-read your own file and delete any line that could be source code, a log line, a secret, a hostname, a URL or a person's
private data. Then tell me: how many lines you removed, and whether any evidence file you wanted to cite was missing.
Do not claim a stage passed unless Section 2's rule holds. Do not round up, do not soften "not run".
```

## Expected outputs

`08-evidence-summary/summary.md` and the agent's note on removals and missing files.

## Stop conditions

- The evidence folder is inside the repository, or contains source files or patches that the agent was told to skip.
- A stage is described elsewhere as passed but has no log or `commands.csv` row: write "not run" and report the conflict.
- The agent finds secrets in an evidence file: report the file path only; security decides.

## Human must approve

The engineer reads the whole summary against the evidence folder before anyone relies on it. The service owner certifies (PLAYBOOK Phase 18).
Before it leaves the VDI: the one-page checklist `templates/what-may-leave-the-vdi.md`.

## Notes

- This is a drafting aid. It does not replace the reviewed diffs, CI results, SBOMs and sign-offs the playbook lists as certification evidence.
