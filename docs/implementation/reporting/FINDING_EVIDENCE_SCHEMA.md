# Finding & Evidence Schema

**Module:** `src/reporting/intelligence-report.ts`
**Report Schema Version:** `1` (`EnterpriseMigrationReport.schema`)

## Overview

`UnifiedFinding` normalizes findings produced by:
- `analyzeCompatibilityV2` (`src/compat/engine-v2.ts`)
- `analyzeEcosystemDependencies` (`src/deps/ecosystem-intel.ts`)
- `runIsolatedValidationPipeline` (`src/runtime/validation-orchestrator.ts`)

Duplicate findings across engines are merged while preserving all `evidenceSources` for full provenance.

## `UnifiedFinding` Fields

| Field | Type | Description |
| --- | --- | --- |
| `findingId` | `string` | Deterministic ID prefixed with `NXU-` |
| `ruleId` | `string` | Underlying rule or dependency identifier |
| `category` | `string` | Domain category (runtime, dependency, native, config, validation) |
| `title` | `string` | Concise human-readable title |
| `description` | `string` | Technical description of the issue |
| `sourceMajor` | `number` | Source Node.js major version (e.g., 14, 16, 18, 20, 22) |
| `targetMajor` | `number` | Target Node.js major version (e.g., 24) |
| `file` | `string` | Relative or workspace file path |
| `line` | `number` | 1-based line number |
| `column` | `number` | 1-based column number |
| `detectionMethod` | `'ast' \| 'semantic' \| 'config' \| 'dependency' \| 'native' \| 'runtime'` | Primary detection layer |
| `severity` | `UnifiedSeverity` | `'critical' \| 'high' \| 'medium' \| 'low' \| 'informational' \| 'unknown'` |
| `confidence` | `Confidence` | Detection confidence |
| `certainty` | `CertaintyLevel` | `'confirmed-incompatibility' \| 'probable-incompatibility' \| 'potential-concern' \| 'informational' \| 'unknown'` |
| `evidenceSources` | `string[]` | Provenance list of engines/checks that observed this finding |
| `dependencyInfo` | `object \| undefined` | Optional `{ name, installedVersion, recommendedVersion, targetCompat }` |
| `runtimeImpact` | `string` | Expected runtime failure or behavior change |
| `remediation` | `string` | Actionable fix guidance |
| `recipeIds` | `string[]` | Associated codemod/migration recipe IDs |
| `remediationClass` | `RemediationClass` | Auto-fix classification |
| `validationStatus` | `ValidationOutcome \| 'not-run'` | Runtime validation status |
| `documentationUrls` | `string[]` | Reference URLs (never fabricated) |
| `explanation` | `FindingExplanation` | 7-part structured explanation |
| `risk` | `RiskClassification` | Multi-dimensional risk profile |
| `analyzedAt` | `string` | ISO-8601 timestamp |
