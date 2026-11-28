---
description: Summarise the state of the evidence folder and list what is missing for the next gate.
argument-hint: [service-dir]
---

Evidence state (read-only).

Service folder (blank means the current folder): $ARGUMENTS

1. Take the evidence folder and the fleet folder from the session parameters. List the files in the evidence folder with their sizes. Do not open any file whose name suggests a credential, a key or customer data.
2. Run `nexus baseline check SERVICE_DIR --evidence EVIDENCE_DIR --audit-log EVIDENCE_DIR/nexus-audit.jsonl` and `nexus fleet gate SERVICE --fleet FLEET_DIR --to NEXT_STATE`, where NEXT_STATE is the state the fleet status names as next. Use the launcher named in the session parameters.
3. Make two lists: what the evidence folder holds, and what is missing for the next gate. For each missing item name the producer (a NEXUS command, an engineer, a reviewer) and, if a human has to type a command, give the command text without running it.
4. Never write, move or delete anything in the evidence folder. Never fill in a missing file yourself.
5. Never claim a stage passed unless a file in the evidence folder shows that it ran.

Reply format: what I ran (command, exit code), what I found, what I changed ("nothing changed"), what I could not verify, what I need from you.
