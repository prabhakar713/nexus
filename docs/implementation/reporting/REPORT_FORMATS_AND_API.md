# Report Formats and API

**Module:** `src/reporting/intelligence-report.ts`
**CLI Command:** `nexus intelligence-report <projectDir>`

## Supported Export Formats

`renderEnterpriseReport(report, format)` supports 5 formats:

| Format | Flag / Argument | Output Characteristics |
| --- | --- | --- |
| JSON | `'json'` | Full `EnterpriseMigrationReport` (`schema: 1`) |
| Markdown | `'md'` | Human-readable summary starting with `# NEXUS Migration Intelligence Report` |
| HTML | `'html'` | Self-contained `<!doctype html>` report |
| CSV | `'csv'` | Tabular export with header `findingId,ruleId,file,...` |
| SARIF | `'sarif'` | SARIF `2.1.0` JSON for GitHub Code Scanning / IDE ingestion |

## CLI Usage

```bash
nexus intelligence-report <projectDir> \
  --from 14 \
  --to 24 \
  --format md \
  --out report.md \
  --fail-on-critical \
  --min-completeness 80
```

## SDK API (`src/sdk/index.ts`)

- `buildEnterpriseMigrationReport(projectDir, opts)`
- `renderEnterpriseReport(report, format)`
- `scoreMigrationReadiness(findings, deps, validation, weights?)`
- `evaluateCiPolicyGates(findings, deps, scoring, policy?)`
- `DEFAULT_SCORING_WEIGHTS`
