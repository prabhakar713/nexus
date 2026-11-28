---
description: Run nexus selftest (24 checks, no network, no npm) and summarise the result by check id.
argument-hint: [evidence-dir]
---

Self-test of this NEXUS installation (read-only for the repository).

Evidence folder (blank means the one named in the session parameters): $ARGUMENTS

1. The evidence folder must be outside any git work tree. If it is missing, ask me and stop.
2. Run `nexus selftest --out EVIDENCE_DIR/selftest.json` with the launcher named in the session parameters. If the file already exists, choose a new name with the UTC date and time. Never overwrite a result.
3. Exit 0 means no check failed (warnings are allowed). Exit 1 means at least one check failed. Exit 2 is a usage error: report the message and stop.
4. Read `EVIDENCE_DIR/selftest.json`. Summarise by check id: PASS, WARN, FAIL, and "not run". For every WARN and FAIL give the id, the name and the code NEXUS prints, and say what a human can do about it. Do not guess a cause that the file does not state.
5. Say plainly that this run covers this machine only. A run on the Windows VDI is a separate run; do not claim it from this one.

Reply format: what I ran (command, exit code, evidence file), what I found, what I changed ("nothing changed"), what I could not verify, what I need from you.
