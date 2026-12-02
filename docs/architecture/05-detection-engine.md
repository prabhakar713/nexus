# 05 — Detection Engine

**Diagrams:** [07-detection-engine.mmd](diagrams/07-detection-engine.mmd) · [08-detection-rule-execution.mmd](diagrams/08-detection-rule-execution.mmd)

## How NEXUS Identifies Problems (`src/detect/`)
- **AST-First (No Blind Regex on Code):** `analyseSourceFile(sf, file)` in `src/detect/index.ts` walks every `ts-morph` AST descendant (`sf.forEachDescendant`), resolving module bindings (`resolveExpression`, `moduleOfBase`, `calleeTarget` in `src/core/binding.ts` & `src/detect/checks.ts`) against `memberRules` and `callRules` built from `RULES` (`src/detect/rules.ts`).
- **Additional Detectors:** Runs `runExtraDetectors()` (`src/detect/extra.ts`), `runT38Detectors()` (`src/detect/t38-checks.ts`), and `findUnproven()` (`src/core/binding.ts`) for dynamic `require(expr)`, computed property access, and spreads.
- **Configuration Inspection:** `analyseConfigText()` (`src/detect/config-rules.ts`) and `analyseT38Config()` (`src/detect/t38-config-rules.ts`) evaluate `package.json`, `Dockerfile`, CI YAML, and PM2 configs.
- **Confidence & Severity:** Every finding's confidence is `weaker(bindingConfidence, rule.confidence)` (`SAFE`, `REVIEW`, or `UNPROVEN`). Any `UNPROVEN` site forces `complete: false` and blocks `CLEAN` verdict. **Zero AI/LLM calls occur in `detectInDir()`.**
- **Example (`util.isArray(x)` -> `NX-R001`):** `resolveExpression` resolves `util` to built-in `'util'` (`SAFE`), `calleeTarget` matches `util.isArray` in `callRules`, `runCheck` confirms `SAFE`, and `Finding` is emitted with `{ file, line, ruleId, severity, message, confidence: 'SAFE' }`.
