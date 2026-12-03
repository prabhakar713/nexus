# 9. AI Integration Architecture

```mermaid
flowchart LR
  DET["Deterministic Findings & Failure Classifier"] --> RET["Context Retrieval (src/ai/retrieval.ts)"]
  RET --> SAFE["Prompt Safety Filter (src/ai/safety.ts)"]
  SAFE --> PROV["AiProvider (none [default] | openai | azure-openai | anthropic | local | enterprise-hosted)"]
  PROV --> PROP["Zod Schema Parse (AiFixProposalSchema)"]
  PROP --> GATE["validateTransformation() (syntax + exported symbol preservation)"]
  GATE --> APP["Requires Approval (always for AI / security-sensitive files)"]
```
