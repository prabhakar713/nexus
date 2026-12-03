# 4. Scan and Detection Pipeline

```mermaid
flowchart LR
  IN["Project Directory"] --> SCAN["scanProject() (src/scanner/index.ts)"]
  SCAN --> FILES["listSourceFiles() + package.json + Dockerfile + CI + K8s"]
  IN --> DET["detectInDir() (src/detect/index.ts)"]
  DET --> AST["ts-morph AST + resolveExpression() (65 rules NX-R001..NX-R065)"]
  DET --> CFG["Config & T38 Detectors (config-rules.ts, t38-checks.ts)"]
  AST --> TA["Optional --type-aware Pass (src/detect/type-aware.ts)"]
  CFG --> TA
  TA --> CONF["Confidence Gates (SAFE / REVIEW / UNPROVEN) + decideVerdict()"]
  CONF --> OUT["DetectReport (CLEAN / FINDINGS / INCONCLUSIVE)"]
```
