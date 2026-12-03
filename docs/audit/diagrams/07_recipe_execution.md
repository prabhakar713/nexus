# 7. Recipe Execution Architecture

```mermaid
flowchart LR
  SEL["resolveRecipes() (25 code + 8 config + 3 opt-in + 4 composite)"] --> TREE["analyseTree() (src/core/runner.ts)"]
  TREE --> AST["ts-morph AST + SiteBuilder + resolveExpression()"]
  AST --> BUILD["build() Confidence Gate (SAFE edits accepted; REVIEW/UNPROVEN left-unchanged)"]
  BUILD --> VER["preVerify: verifyOutsideRanges() + verifyKind()"]
  VER -->|"write: false"| DRY["Dry-Run Diff / Patch / Plan JSON"]
  VER -->|"write: true"| SAFE["recoverJournal() -> assertSafeToWrite() -> writeChanged()"]
  SAFE --> ATOMIC["writeAtomic() + post-write byte/reparse verification"]
```
