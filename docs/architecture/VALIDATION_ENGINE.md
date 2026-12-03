# Validation engine

`validateHit` and `annotateFindings` in `src/detect/validate.ts` judge a hit that the detector already produced. They do not re-parse the file and they do not invent a Node.js change that is not on the rule.

## 6. Evidence validation

```mermaid
flowchart TD
  F["Finding"] --> CAT{"ruleById"}
  CAT -->|missing| UN["unable-to-validate"]
  CAT --> CONF{"confidence"}
  CONF -->|UNPROVEN| UN
  CONF --> HOP{"target major is a whole number and is at least sinceMajor"}
  HOP -->|no| NA["not-applicable"]
  HOP -->|yes| REV{"confidence"}
  REV -->|REVIEW| NR["needs-review"]
  REV -->|SAFE and must-fix| OK["confirmed"]
  REV -->|SAFE and any other severity| LIKE["likely"]
```

Severity is not raised. A `must-fix` rule with `REVIEW` stays `needs-review`. There is no `false-positive` status: this function cannot prove a hit is wrong. Suppression of a typed non-Node receiver is a separate pass.

## 8. False-positive handling that exists

```mermaid
flowchart TD
  DET["detect findings"] --> TA{"nexus detect --type-aware and tsconfig.json loads"}
  TA -->|no| KEEP["findings unchanged"]
  TA -->|yes| LOOP["property access on the finding's line"]
  LOOP --> R011["_headers or _headerNames: drop when the type is not ServerResponse or OutgoingMessage"]
  LOOP --> R001["createCipher or createDecipher: drop when the type text does not contain crypto"]
  LOOP --> R006["assert: drop when the type text does not contain Process"]
  LOOP --> R003["url.parse-shaped access: existing non-URL drop"]
  LOOP --> R012["new Buffer: existing non-BufferConstructor drop"]
```

`NX-R001` and `NX-R006` were collected for this pass and then ignored. They are now inspected. A type of `any` or `unknown` is kept.

## 9. Aggregation

```mermaid
flowchart TD
  ALL["findings sorted by file, line, rule id"] --> KEY["key is file, line, column, ruleId, message"]
  KEY --> FIRST["first hit kept and annotated"]
  KEY --> REST["later identical hits counted in duplicatesCollapsed"]
  FIRST --> DIFF["a different line or a different message is a separate finding"]
```

Same rule in two files stays two findings. Same dependency mentioned from two call sites stays two findings. This pass does not invent a root-cause group for a shared package.
