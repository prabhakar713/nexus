# Compatibility engine

This phase did not replace the planner. `planMigration` and `planProject` still evaluate every major between the source and Node 24. Validation only answers whether a hit's own `sinceMajor` has been reached by the target of this command.

## 7. Version check used on a finding

```mermaid
flowchart TD
  RULE["DetectRule.sinceMajor and DetectRule.source, already on the rule"] --> HOP["detectInDir hop"]
  CLI["nexus detect --from and --to"] --> HOP
  DEF["omitted --to uses TARGET_MAJOR 24"] --> HOP
  HOP --> CMP{"target >= sinceMajor"}
  CMP -->|no| NA["validation not-applicable"]
  CMP -->|yes| EV["confirmed, likely, or needs-review from confidence and severity"]
```

`sinceMajor` is the major written on the rule when that rule was added from a Node.js doc page. `validateHit` does not fetch documentation and does not add dates. If the catalogue is wrong, the status is wrong with it.

The source major is recorded in the `likely` reason when the caller passed it. It does not by itself clear a hit. A service already on Node 22 that still calls `crypto.createCipher` is `confirmed` for a target of 24, because the removal is in the hop.

Dependency compatibility remains `data/dependency-compat.json` and the deps commands. A detect finding is not rewritten into a dependency root cause.

Intermediate majors are still the planner's job (`src/core/plan.ts`, `src/commands/project-plan.ts`). `nexus detect` does not print one finding per intermediate major.
