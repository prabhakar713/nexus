# Fix Validation Workflow

**Module:** `src/healing/fix-workflow.ts` (`executeValidatedFixWorkflow`)

```mermaid
flowchart LR
  I[1. Issue & Proposal] --> D[2-3. Diff]
  D --> A[4. Approval Gate]
  A --> S[5. RollbackManifest Snapshot + Apply]
  S --> T[6. validateTransformation]
  T --> P[7. runValidationPipeline]
  P --> V[8-9. Resolved & Zero New Issues]
  V -->|Pass| OK[10. Validated]
  V -->|Fail| RB[10. Auto-Rollback via executeRollback]
```

No fix is marked `validated` merely because the file was written. Any syntax, export-preservation, pipeline, or custom resolution failure automatically restores the pre-fix snapshot.
