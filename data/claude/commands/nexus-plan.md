---
description: Produce the change plan for one service from plan, detect, inventory and leap check. Stops before any edit.
argument-hint: <service-dir>
---

Change plan (read-only for the repository; gate G2 is mine to approve).

Service folder: $ARGUMENTS

1. Take the evidence folder and the source Node major from the session parameters. Use the launcher named there, and add `--audit-log EVIDENCE_DIR/nexus-audit.jsonl` to every NEXUS command.
2. Run these four, one at a time, saving the output under the evidence folder. After each one, append a row to `EVIDENCE_DIR/commands.csv`: UTC time, directory, command, exit code, output file.
   - `nexus plan --project $ARGUMENTS`
   - `nexus detect $ARGUMENTS`
   - `nexus inventory $ARGUMENTS --out EVIDENCE_DIR/inventory.jsonl --format jsonl`
   - `nexus leap check $ARGUMENTS --catalog LEAP_CATALOG` (use the catalog path from the session parameters; if there is none, skip this step and say so)
3. If a command exits 2, record it and continue with the next read-only command. Do not retry with other flags.
4. Read what you saved, not the source code. Write `EVIDENCE_DIR/change-plan.md`: one row per finding (id, file:line, recipe or "manual", risk), then the dependency steps, then the questions only a human can answer. Mark each item that touches money, authorization or retry logic as "needs domain owner".
5. Stop before any edit. List what I have to approve. Do not run `run`, `apply` or anything with `--write`.

Reply format: what I ran (command, exit code, evidence file), what I found (file:line, id), what I changed ("nothing changed"), what I could not verify, what I need from you.
