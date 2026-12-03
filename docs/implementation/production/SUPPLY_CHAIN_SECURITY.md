# Supply Chain Security

## Production Dependency Audit

Direct production dependencies in `package.json` (6 total):
- `commander` (`^15.1.0`)
- `fast-glob` (`^3.3.3`)
- `semver` (`^7.7.2`)
- `ts-morph` (`^28.0.0`)
- `yaml` (`^2.9.1`)
- `zod` (`^4.6.7`)

## Verification

- `npm audit --omit=dev`: **0 vulnerabilities** observed on production dependencies.
- CI runs `npm ci --ignore-scripts` and `npm audit --audit-level=high --omit=dev` (`.github/workflows/ci.yml`).
- `src/deps/ecosystem-intel.ts` validates lockfile consistency, restrictive `engines`, native addon risks, and refuses to silently downgrade/replace incompatible packages.
