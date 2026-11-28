# 00 Session start (preflight and first message)

Phase: before Phase 0/1. Gate: G0 (ticket owner confirms the intake).
Inputs: `{{SERVICE_NAME}}`, `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{NEXUS}}`, `{{TICKET}}`, `{{FROM_MAJOR}}`, `{{BRANCH}}`.

## Human checklist (before opening Claude Code)

1. The change ticket exists with approvers named (PLAYBOOK Phase 0). The bank has approved the Claude deployment for source
   code of this service (OPEN-QUESTIONS Q1). If not, **stop**: no source code goes into any prompt.
2. The service is a clean git clone: `git status` is empty. Create the working branch yourself:
   `git switch -c {{BRANCH}}`.
3. Make the evidence folder, **outside** the repo: `{{EVIDENCE_DIR}}` (layout: `templates/evidence-folder-layout.md`).
4. Choose the Node for this terminal. Put the service's current Node (`{{FROM_MAJOR}}`) first on PATH in this terminal
   only, as the VDI guide says. NEXUS uses its own Node through `{{NEXUS}}` (set `NEXUS_NODE` for that if needed). Never run
   NEXUS on the service's old Node.
5. Install the rule files (see `README.md`): `CLAUDE.service.md` saved as `CLAUDE.local.md` with the placeholders filled;
   `settings.service.example.json` saved as `.claude/settings.local.json` with `REPLACE-NEXUS-LAUNCHER` replaced. Add both
   file names to `.git/info/exclude`. Copy both into `{{EVIDENCE_DIR}}/claude-config/`.
6. If the repo already contains a `.claude/` folder, `CLAUDE.md`, or `AGENTS.md`, read them first. Repository-supplied settings
   and hooks run with your rights (CONFIRMED-FACTS C9). Do not start until a second person has reviewed them.
7. Export the evidence path so the audit hook can find it (only if you registered `hooks/audit-log.mjs`):
   PowerShell `$env:NEXUS_EVIDENCE_DIR = "{{EVIDENCE_DIR}}"`; bash `export NEXUS_EVIDENCE_DIR="{{EVIDENCE_DIR}}"`.
8. Start Claude Code **in `{{SERVICE_DIR}}`**, adding the evidence folder as a working directory
   (CONFIRMED-FACTS B13): terminal `claude --add-dir "{{EVIDENCE_DIR}}"`. In the VS Code extension use the integrated
   terminal this way if you need the environment variable and the flag. Do not use `--bare` (it skips CLAUDE.md and hooks).
   Do not choose `acceptEdits`, `auto` or `bypassPermissions`.
9. In the session, run `/context` and confirm `CLAUDE.local.md` is loaded; run `/permissions` and confirm the deny rules show.
   If either is missing, stop and fix it.
10. Do the 15-minute rule test in `claude-setup/SETTINGS-EXPLAINED.md` once per VDI image. Not per service.

## Prompt (paste as the first message)

```text
You are helping me upgrade one Node.js service from Node {{FROM_MAJOR}} to Node 24 using NEXUS.
Service: {{SERVICE_NAME}}. Ticket: {{TICKET}}. Working branch: {{BRANCH}}.
Evidence folder (outside the repo): {{EVIDENCE_DIR}}. NEXUS launcher: {{NEXUS}}.

Read the session rules in CLAUDE.local.md now and follow them. Do not start any phase yet.

Do only this, using read-only commands:
1. Run: git branch --show-current ; git status ; node --version ; npm --version
   Tell me the branch, whether the tree is clean, and the Node and npm versions.
2. Check that {{EVIDENCE_DIR}} exists and that you can write a file named session-start.md there.
3. Write {{EVIDENCE_DIR}}/00-intake/session-start.md with: the values above, the four command results, the UTC time,
   and one line per rule file loaded (CLAUDE.local.md; settings you can see with /permissions).
   Do not include any file content from the repository.
4. List any mismatch between my parameters and what you observed (for example, the branch is not {{BRANCH}}, or
   the Node major is not {{FROM_MAJOR}}).

Stop after step 4 and wait. Do not read source files. Do not run NEXUS yet.
```

## Expected outputs

- `{{EVIDENCE_DIR}}/00-intake/session-start.md` with the parameters and the observed values.
- A short reply listing mismatches (or "none").

## Stop conditions

- Not on the working branch, or the tree is not clean: tell the human; do not fix it yourself.
- Node major does not match `{{FROM_MAJOR}}`: the human fixes PATH.
- The evidence folder is not writable or not outside the repository.
- A command prompts for something unexpected.

## Human must approve (G0)

The ticket owner confirms the intake record (service, source Node, branch, evidence path) and that the bank's AI
data-handling approval covers this service.
