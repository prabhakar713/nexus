# What may leave the VDI (one page, DRAFT: the bank's data-classification rules decide)

Print or pin this. It extends section 8 of the NEXUS VDI guide ("Only reports, never source code") to the AI-assisted workflow.
If the bank's policy says anything stricter, the policy wins. When unsure: do not send, ask security.

## Never leaves the VDI

- Source code of any service, in any form: files, snippets, diffs, **patches** (`03-recipes/*.patch`, `*.diff`), screenshots of code.
- Secrets and key material: `.env*`, tokens, passwords, passphrases, private keys, keystores, certificates' private parts, `.npmrc`.
- Customer data, account numbers, names, real payloads, production logs, test output that contains any of these.
- Raw command logs (`install.log`, `test.log`, …): they can contain data and internal names.
- The Claude transcript folder (`~/.claude/projects/` in the user profile): plaintext, can contain every file the assistant read. It is local and expires (kit: 7 days).
- Anything from the evidence folder not named in the next section.

## May leave, after the check below

- `08-evidence-summary/summary.md` (counts, rule ids, file path + line, command lines, exit codes, commit ids and subjects).
- `finding-register.csv` (evidence column holds file:line only).
- NEXUS `scan.json`, `detect.json`, `plan.json`, `report.md`: file paths, line numbers, rule ids, version declarations. They contain **no source code and no values** by
  NEXUS design (D5, tested in the NEXUS repo), but they do contain internal file names.
- Approval records and the daily status report (names and roles; no content).

## Check before sending anything (all must be yes)

- [ ] I opened the file and read it, not only the AI summary.
- [ ] No line of source code, no value that looks like a secret, no URL or hostname unless policy allows internal names.
- [ ] File names and package names are acceptable to share under the bank's rule for internal naming.
- [ ] The route is the approved file-transfer route, to a named recipient.
- [ ] Redactions are recorded in the file header ("redacted: file paths of X").

## What also leaves the VDI without your action (know this)

Claude Code sends your prompts, the files it reads, and tool outputs to the model provider over the network (CONFIRMED-FACTS G1). That is the data flow the bank must have
approved (OPEN-QUESTIONS Q1). Do not paste anything into a prompt that you would not be allowed to send to that provider. `/feedback`, `/bug` and `/share` send the
conversation including code to Anthropic (G5): do not use them.

## If something leaked

Stop the session, do not delete evidence, tell security and the service owner at once with: what, where, when, which account. Do not try to "fix" it quietly.
