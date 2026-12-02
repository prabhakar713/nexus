# Enterprise Validation Strategy

Implemented in `src/healing/validation-pipeline.ts` (`runValidationPipeline`) and `src/runtime/verifier.ts` (`verifyRuntimeExecution`):

1. **Syntax & Typecheck:** Full `ts-morph` syntax diagnostics across all source files + fail-closed local `tsc --noEmit` (`executeScripts=true`).
2. **Dependency Integrity:** `buildDependencyGraph` peer-conflict and lockfile completeness verification.
3. **Framework & Domain Compatibility:** `detectFrameworksAndTooling`, `analyzeKafkaArchitecture`, and `analyzeDatabaseCloudAndApis`.
4. **Application Scripts & Runtime Probe:** Local `npm run lint`, `npm test`, `npm run build`, and Node 24 startup + `SIGTERM` graceful-shutdown verification (`verifyRuntimeExecution`).
5. **API Route & Critical-Finding Gate:** Pre/post route comparison (`baselineRoutes` vs discovered `routes`) and `must-fix` Kafka/syntax blockers prevent `overallPassed: true` whenever unresolved critical issues exist.
6. **Rollback Verification:** SHA-256 manifest verification via `executeRollback` (`src/enterprise/rollback.ts`) prevents silent clobbering of post-migration developer edits unless `--force` is passed.
