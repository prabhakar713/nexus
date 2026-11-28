# 01 Discovery: scan, detect, plan (read-only)

Phase: PLAYBOOK Phase 1 (also collects inputs for Phases 3 and 4). Gate: G2 (before any edit).
Inputs: `{{SERVICE_NAME}}`, `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{NEXUS}}`, `{{FROM_MAJOR}}`, `{{TICKET}}`.
Preconditions: prompt 00 done and G0 approved. The service's own Node is first on PATH; NEXUS runs on its own Node.

## Two ways to run the commands (choose one, record which)

- **Mode A (safest):** the engineer runs the NEXUS commands from the VDI guide section 6 in a normal terminal and the
  agent only reads the resulting files. Use this if redirecting output prompts too often or PowerShell encoding is a concern.
  (Windows PowerShell 5.1 `>` writes UTF-16; the VDI guide uses `| Set-Content -Encoding utf8`. General PowerShell
  behaviour, not from the Claude docs: confirm on the VDI.)
- **Mode B:** the agent runs them. Each redirect into the evidence folder will prompt: approve only if the target path is
  under `{{EVIDENCE_DIR}}`.

## Prompt (paste)

```text
Discovery for service {{SERVICE_NAME}} (Node {{FROM_MAJOR}} to 24), ticket {{TICKET}}. This phase is READ-ONLY for the
repository. You may write only into {{EVIDENCE_DIR}}/01-discovery/. Follow CLAUDE.local.md.

Mode: <A: I have already produced the NEXUS JSON files in {{EVIDENCE_DIR}}/01-discovery/; read them. | B: run the commands yourself.>

Step 1. Environment (read-only): git rev-parse --show-toplevel ; git status ; git log -5 --oneline ; node --version ; npm --version.
Step 2. NEXUS, one command at a time, saving stdout as JSON to {{EVIDENCE_DIR}}/01-discovery/ and adding
        --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl to each command:
        a) {{NEXUS}} doctor                                  -> doctor.json
        b) {{NEXUS}} scan {{SERVICE_DIR}}                    -> scan.json
        c) {{NEXUS}} detect {{SERVICE_DIR}}                  -> detect.json
        d) {{NEXUS}} plan --from {{FROM_MAJOR}} --to 24      -> plan.json
        e) {{NEXUS}} deps {{SERVICE_DIR}} --target 24        -> deps.json
        f) {{NEXUS}} certs {{SERVICE_DIR}}                   -> certs.json
        g) {{NEXUS}} sbom {{SERVICE_DIR}} --out {{EVIDENCE_DIR}}/01-discovery/sbom-before.json
        h) {{NEXUS}} report {{SERVICE_DIR}} --from {{FROM_MAJOR}} --to 24 --out {{EVIDENCE_DIR}}/01-discovery/report
        After EVERY command, append a row to {{EVIDENCE_DIR}}/commands.csv: UTC time, directory, command, exit code,
        output file. Exit code 0 is fine; 1 means findings at a --fail-on level; 2 means an error. If a command
        exits 2, record it and continue to the next read-only command; do not retry with different flags.
Step 3. Read the JSON you saved (not the source code). Write {{EVIDENCE_DIR}}/01-discovery/discovery-summary.md with:
        - declared runtimes found (engines, .nvmrc, Dockerfile FROM lines, CI Node versions) as file and line or key only
        - detect findings: counts by severity; then a table of rule id, severity, file, line, count per file
        - scan facts that matter for Node 24 (package manager and lockfile version, native or install-script hints from deps)
        - certs summary: file, type, size category only
        - plan: the knowledge-base ids that apply between {{FROM_MAJOR}} and 24, with their evidence labels as NEXUS prints them
        - anything NEXUS printed under skipped or errors
        - "Not covered by any NEXUS rule" section: list only items you can see from declared configuration (for example
          a Dockerfile base image), each marked "confirm" with the reason. Do NOT infer behaviour from source reading.
        Never include source lines, secret values, hostnames, or customer data. File path and line number only.
Step 4. Write {{EVIDENCE_DIR}}/04-findings/finding-register.csv with one row per detect finding, using the header in
        templates/finding-register.csv. Leave owner, approver and lane empty; set status to "open".
Step 5. Write {{EVIDENCE_DIR}}/01-discovery/questions-for-humans.md: what you could not determine (host OS and glibc,
        how Node is installed on hosts, load-balancer idle timeout, APM agents, FIPS, loaders and NODE_OPTIONS in CI).

If scan.json reports secrets: report the file path and type only. Do not open the file.
Stop after Step 5. Give me: what ran (with exit codes), the counts, the three highest-risk items, and what you need approved.
```

## Expected outputs (in `{{EVIDENCE_DIR}}`)

`01-discovery/{doctor,scan,detect,plan,deps,certs}.json`, `sbom-before.json`, `report/report.json` and `report.md`,
`discovery-summary.md`, `questions-for-humans.md`, `04-findings/finding-register.csv`, `commands.csv`,
`nexus-audit.jsonl`. No source lines anywhere.

## Stop conditions

- `doctor` fails (Node too old for NEXUS, parser missing): the human fixes the NEXUS install; do not continue.
- The tree is dirty or the branch is wrong at Step 1.
- `detect` reports `errors` or `skipped` files: record them; continue only to summarise, do not analyse the skipped files by hand.
- The agent is asked to open a forbidden file (a scan hit on `.env` or a key).
- Any command is refused by a permission rule or the guard hook. Report; do not try a variation.

## Human must approve (G2, before any edit)

The engineer and the service owner read `discovery-summary.md` and the register, confirm the target is Node 24, and tick
the "ready for baseline" line in the change ticket. Nobody approves recipes yet.

## Notes

- The register rows come only from NEXUS findings. Items the rules do not cover are listed separately as "confirm", never
  as findings, until a person decides.
- Hostnames, internal paths and file names can be sensitive. See `templates/what-may-leave-the-vdi.md` before sharing.
