# Enterprise Project Configuration

Single-service enterprise policies are loaded by `src/enterprise/project-config.ts` from `.nexusrc.json` or `nexus.config.json`.

## Supported Fields (`.strict()` Validated)
- `sourceMajor` (10–23), `targetMajor` (12–26, default `24`)
- `strategy`: `'minimal' | 'recommended' | 'comprehensive' | 'security'`
- `bankingProfile`: `boolean`
- `typeAware`: `boolean`
- `pluginAllowlist`: `string[]`
- `qualityGates`: `{ blockOnCritical, blockOnPeerConflicts }`

Unknown keys are rejected loudly to prevent silent policy misconfiguration.
