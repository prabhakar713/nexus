# Custom Rule Development

**Example Implementation:** `src/plugins/examples/internal-compat-rule-plugin.ts` (`ORG-R001`)

Custom rules implement `CustomCompatRule` (`{ id, evaluate(ctx) => CustomCompatFinding[] }`), returning `ruleId`, `severity`, `confidence`, `file`, `line`, `evidence`, `explanation`, `remediation`, and `documentationUrl`. `executeCustomRules()` automatically deduplicates against `coreKeys`.
