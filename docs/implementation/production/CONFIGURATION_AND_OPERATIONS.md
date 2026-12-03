# Configuration and Operations

**Schema:** `ProductionPlatformConfigSchema` (`src/security/repo-guard.ts`)
**Example Config:** `nexus.config.example.yaml`

## Validated Configuration Keys

| Section | Keys | Safe Defaults |
| --- | --- | --- |
| `supportedMajors` | `number[]` (`14..26`) | `[14, 16, 18, 20, 22, 24]` |
| `scanner` | `maxDepth`, `maxFiles`, `maxFileBytes`, `excludeGlobs` | `20`, `10000`, `2 MiB`, `DEFAULT_SENSITIVE_EXCLUSIONS` |
| `runtimeValidation` | `provider`, `timeoutMs`, `memoryMb`, `cpus`, `allowNetwork` | `'docker'`, `60000`, `1024`, `'1.0'`, `false` |
| `concurrency` | `maxJobs` | `4` |
| `logging` | `level`, `redactSecrets` | `'info'`, `true` |

`validateProductionConfig(raw)` validates all inputs at startup via Zod and rejects out-of-range limits.
