# Enterprise Migration Quality Gates

Implemented in `src/enterprise/risk-gates.ts` and exposed via `nexus quality-gate <projectDir>`.

## Mandatory Gates
- `no-critical-compat` — blocks if unresolved critical compatibility findings exist.
- `no-peer-conflicts` — blocks if lockfile/manifest peer dependency conflicts exist.
- `banking-approvals` — blocks if banking-domain packages lack explicit approval (`--banking`).
- `validation-passed` — blocks if validation stages fail.

Any gate can be explicitly waived with `--waive <gate:reason>` for audited exception tracking.
