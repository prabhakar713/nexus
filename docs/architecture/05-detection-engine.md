# 05 — Detection Engine

**Diagrams:** [07-detection-engine.mmd](diagrams/07-detection-engine.mmd) · [08-detection-rule-execution.mmd](diagrams/08-detection-rule-execution.mmd)

NEXUS performs **deterministic static analysis** combining `ts-morph` AST traversal, lexical/import binding resolution, targeted call-argument predicates, config/YAML/Dockerfile pattern matching, and optional `tsconfig.json` type checking. **No AI/LLM calls occur in the detection engine.**

---

## 1. Detection Pipeline (Actual vs. Missing Stages)

```text
Source File / Config File
  │
  ├─► [IMPLEMENTED] Safe Read (`readSourceFile`: UTF-8, <= 2 MiB, no symlinks, BOM strip)
  ├─► [IMPLEMENTED] Cache Check (`FileSystemDetectCache.get`: sha256 + NEXUS_VERSION + RULES.length)
  ├─► [IMPLEMENTED] AST Parse (`project.createSourceFile` with `skipLoadingLibFiles: true`)
  ├─► [IMPLEMENTED] Binding Resolution (`resolveExpression()` / `calleeTarget()`, MAX_DEPTH = 4)
  ├─► [IMPLEMENTED] Rule Execution:
  │     ├─ memberRules (`PropertyAccessExpression`, `ElementAccessExpression`, Import/Export/BindingElement)
  │     ├─ callRules (`CallExpression`, `NewExpression` + `runCheck()`)
  │     ├─ Import Assertions (`ImportDeclaration`/`ExportDeclaration`/`import(..., { assert })` → `NX-R010`)
  │     ├─ `runExtraDetectors()` (`src/detect/extra.ts`) & `runT38Detectors()` (`src/detect/t38-checks.ts`)
  │     ├─ `findUnproven()` (`dynamic-import`, `dynamic-require`, `computed-property`, `spread`, `reassignable-alias`, `unresolved-binding`)
  │     └─ Config Rules (`analyseConfigText()`, `analyseT38Config()`)
  ├─► [IMPLEMENTED] Confidence & Finding Creation (`weaker(bindingConfidence, rule.confidence)`)
  ├─► [IMPLEMENTED] Optional Type-Aware Pass (`applyTypeAwarePass()` in `src/detect/type-aware.ts`)
  └─► [NOT IMPLEMENTED] Inter-procedural / Cross-File Taint & Suppression Engine
```

---

## 2. Detection Mechanisms & Rule Tables (`src/detect/`)

| Mechanism | Source Module(s) | Input | Matching Logic | Output |
|---|---|---|---|---|
| **Member & Destructuring Rules** | `src/detect/rules.ts`, `src/detect/index.ts` | AST nodes (`PropertyAccess`, `ElementAccess`, `ImportSpecifier`, `BindingElement`) | Resolves base via `resolveExpression()`, normalizes module (`moduleOfBase()`), matches `memberRules` map, runs optional `rule.refine` (e.g., `process-binding`) | `Finding` with `weaker(target.confidence, rule.confidence)` |
| **Call-Site Rules & Predicates** | `src/detect/rules.ts`, `src/detect/checks.ts` | `CallExpression` / `NewExpression` | Resolves callee via `calleeTarget()`, matches `callRules`, evaluates `runCheck()` (`'hit' \| 'miss' \| 'unproven'`) | `'hit'` → `Finding`; `'unproven'` → `UnprovenSite('unknown-arguments')` |
| **Outgoing Headers Special Rule** | `src/detect/index.ts` (`OUTGOING_HEADERS_RULE`) | `PropertyAccess` / `ElementAccess` for `_headers` / `_headerNames` | Emits `NX-R011` (`SAFE`), optionally promoted/suppressed later by `applyTypeAwarePass()` | `Finding` |
| **Import Assertions** | `src/detect/index.ts` (`IMPORT_ASSERT_RULE`) | Static/dynamic `import` with `assert` clause | AST attribute/argument check for `assert` keyword | `Finding` (`NX-R010`) |
| **Custom & T38 AST Detectors** | `src/detect/extra.ts`, `src/detect/t38-checks.ts`, `src/detect/t38-rules.ts` | `SourceFile` | Specialized AST queries (`NX-R049`..`NX-R060`, e.g., Buffer/crypto/util/fs edge cases) | `Finding[]` (confidence capped via `weaker()`) |
| **Config & Infra Analyzers** | `src/detect/config-rules.ts`, `src/detect/t38-config-rules.ts` | `package.json`, `.nvmrc`, `Dockerfile*`, workflows, `ecosystem.config.*` | Regex + JSON/YAML structural checks | `Finding[]` |
| **AST-Scoped Fingerprinting** | `src/detect/index.ts` (`fingerprintSourceFindings()`) | `SourceFile`, `file`, `Finding[]` | Maps each finding line to `enclosingScopeName()` (`func`/`class`/`method`/`top`), tracks per-`(ruleId::scope)` 1-based counter, computes `fp-${fnv1aHex}` | `Map<string, string>` keyed by `${ruleId}::${file}:${line}` |

---

## 3. Confidence & Verdict Model (`src/core/confidence.ts`)

- **Confidence Levels (`CONFIDENCE_ORDER`):** `'SAFE'` (index 0, strongest) `<` `'REVIEW'` (index 1) `<` `'UNPROVEN'` (index 2, weakest).
- **`weaker(a, b)`:** Always takes the more conservative (higher-index) confidence between binding resolution and rule metadata.
- **Severity (`Severity`):** `'must-fix' | 'requires-testing' | 'verify' | 'recommended'`.
- **Verdict (`decideVerdict()`):**
  - `complete = unproven === 0 && skipped === 0 && errored === 0`
  - If `resolvedFindings > 0` → `{ verdict: 'FINDINGS', complete }`
  - Else → `{ verdict: complete ? 'CLEAN' : 'INCONCLUSIVE', complete }`

---

## 4. Concrete Finding Walkthrough (`new Buffer(size)` → `NX-R001` / `RegisterItem`)

1. **Source Code (`src/legacy.js`, line 12):** `function alloc(n) { return new Buffer(n); }`
2. **AST & Binding:** `detectInDir()` creates `SourceFile` (`skipLoadingLibFiles: true`). `analyseSourceFile()` visits `NewExpression` (`new Buffer(n)`). `calleeTarget()` resolves `Buffer` via `resolveIdentifier()` → `{ kind: 'global', name: 'Buffer', confidence: 'SAFE' }` (because no local `Buffer` declaration shadows it in `src/legacy.js`).
3. **Rule Match:** Matches `Buffer` constructor rule in `callRules` with `check` evaluating constructor arguments → `'hit'` (`confidence: 'SAFE'`).
4. **Finding Created:**
   ```json
   {
     "file": "src/legacy.js",
     "line": 12,
     "ruleId": "NX-R001",
     "severity": "must-fix",
     "message": "...",
     "confidence": "SAFE"
   }
   ```
5. **Fingerprint & Register Enrichment (`buildReport()`):** `fingerprintSourceFindings()` resolves line 12's enclosing scope to `'alloc'`, assigns sequence `1`, and produces `fp-<fnv1aHex('src/legacy.js::NX-R001::alloc::1')>`, stored on `RegisterItem.fingerprint`.
