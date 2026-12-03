# Detection engine

`detectInDir` in `src/detect/index.ts` lists source files, parses them with ts-morph, and runs the existing rule tables. It does not add rules.

## 4. File filtering and parsing

```mermaid
flowchart TD
  DIR["detectInDir"] --> LIST["listSourceFiles"]
  LIST --> GEN["listUnreadGenerated: dist, build, coverage are skipped, not parsed"]
  LIST --> READ["readSourceFile"]
  READ --> SKIP["skipped: symlink, size, binary"]
  READ --> PARSE["ts-morph SourceFile, one project unless a batch runner is set"]
  PARSE --> ERR["parse or read error is stored on errors and file status"]
  DIR --> CFG["CONFIG_GLOB and T38 config globs, text rules, not the AST"]
```

A parse failure is an `errors` row. It makes the verdict `INCONCLUSIVE` when nothing else was resolved. It is not dropped.

## 5. Rule execution

```mermaid
flowchart TD
  SF["analyseSourceFile"] --> PA["PropertyAccess and ElementAccess"]
  PA --> BIND["resolveExpression to a Node module or global process"]
  BIND --> MEM["memberRules for module.member"]
  SF --> IMP["ImportSpecifier, ExportSpecifier, object binding"]
  SF --> CALL["Call and New: callRules plus runCheck"]
  SF --> EXTRA["runExtraDetectors and runT38Detectors"]
  SF --> UNP["findUnproven for dynamic require, computed member, spread"]
```

Rules live in `src/detect/rules.ts`, `extra.ts`, `t38-checks.ts`, and the config text modules. Selection is the prebuilt `memberRules` and `callRules` maps. A rule runs when the resolved module and member match. There is no second parser.

## 6. Finding creation

```mermaid
flowchart TD
  HIT["rule hit"] --> LINE["line and 1-based column from the node start"]
  HIT --> CONF["confidence is the weaker of the binding and the rule ceiling"]
  TEXT["config text hit"] --> NOCOL["line only, no column"]
  LINE --> ANN["annotateFindings after the whole directory is collected"]
  NOCOL --> ANN
  ANN --> OUT["Finding plus validation and sinceMajor"]
```

`analyseSourceFile` does not set `validation`. `detectInDir` does, after sort.

## 10. Report

`DetectReport` keeps the existing verdict (`CLEAN`, `FINDINGS`, `INCONCLUSIVE`) from `decideVerdict`. Added fields:

- `duplicatesCollapsed` — identical file, line, rule, and message after the first.
- `stats.filesDiscovered` — source files listed.
- `stats.parseFailures` — `errors.length`.

`detectInDir` does not read a clock. The detect sandbox treats `performance.now` as impure. A caller that needs wall time measures around the call.

`nexus detect --from` and `--to` pass the hop into validation. They do not change which rules run. The default target is `TARGET_MAJOR` (24).
