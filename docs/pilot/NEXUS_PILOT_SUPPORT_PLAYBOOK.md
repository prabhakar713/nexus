# NEXUS Pilot Support Playbook

1. **Intake:** Developer submits [NEXUS_PILOT_FEEDBACK_TEMPLATE.md](file:///Users/BOSS/Downloads/NBD-X/nexus/docs/pilot/NEXUS_PILOT_FEEDBACK_TEMPLATE.md) (no source code, tokens, or secrets).
2. **Sanitized Diagnostics:** Collect `nexus doctor`, `nexus --version`, Node.js version, OS, exit code, and sanitized error message.
3. **Severity Triage:**
   - **P0:** Data loss, unsafe mutation, security/egress leak, unrecoverable failure.
   - **P1:** Core pilot workflow blocked on a supported profile.
   - **P2:** Usability or reliability friction with workaround.
   - **P3:** Minor UX/doc enhancement.
4. **Fix & Regression Gate:** Reproduce on sanitized fixture -> fix minimally -> add Vitest regression test -> document workaround/fix in `CHANGELOG.md` and `NEXUS_KNOWN_ISSUES.md`.
