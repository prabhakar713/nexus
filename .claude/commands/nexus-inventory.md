---
description: Run the NEXUS inventory on one service, save it in the evidence folder, and summarise it.
argument-hint: <service-dir>
---

Inventory of one service (read-only for the repository).

Service folder: $ARGUMENTS

1. Take the evidence folder from the session parameters. It must be outside the service repository. If it is missing, ask me and stop.
2. Run: `nexus inventory $ARGUMENTS --out EVIDENCE_DIR/inventory.jsonl --format jsonl --audit-log EVIDENCE_DIR/nexus-audit.jsonl`, where EVIDENCE_DIR is the real evidence folder and `nexus` is the launcher named in the session parameters. Write the output only there.
3. If the command exits 2, report the message and stop. Do not retry with other flags.
4. Read the file you just wrote. Do not read the service's source files for this.
5. Summarise: counts by category, then every item marked REVIEW or UNPROVEN as `file:line` and its id. Never quote source lines.
6. Say what the inventory cannot tell us. Mark any Node.js behaviour you cannot source as "confirm".

Reply format: what I ran (command, exit code), what I found, what I changed ("nothing changed"), what I could not verify, what I need from you.
