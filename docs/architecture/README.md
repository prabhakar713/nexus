# NEXUS Deep Architecture Blueprint

Staff/Principal-Engineer technical reference tracing how NEXUS scans repositories, detects compatibility issues, validates changes, compares baselines, and generates deterministic/hybrid suggestions.

## Architecture Documents
1. [01 — System Overview](01-system-overview.md) ([Diagram 01](diagrams/01-system-architecture.mmd))
2. [02 — Module Architecture](02-module-architecture.md) ([Diagram 02](diagrams/02-module-dependencies.mmd))
3. [03 — Scan Lifecycle](03-scan-lifecycle.md) ([Diagram 03](diagrams/03-scan-lifecycle.mmd))
4. [04 — Scanner Engine](04-scanner-engine.md) ([Diagram 04](diagrams/04-scanner-architecture.mmd), [05](diagrams/05-file-discovery-filtering.mmd), [06](diagrams/06-source-parsing.mmd))
5. [05 — Detection Engine](05-detection-engine.md) ([Diagram 07](diagrams/07-detection-engine.mmd), [08](diagrams/08-detection-rule-execution.mmd))
6. [06 — Validation Engine](06-validation-engine.md) ([Diagram 09](diagrams/09-validation-engine.mmd), [10](diagrams/10-false-positive-filtering.mmd))
7. [07 — Comparison Engine](07-comparison-engine.md) ([Diagram 11](diagrams/11-comparison-engine.mmd), [12](diagrams/12-baseline-management.mmd), [13](diagrams/13-finding-matching-algorithm.mmd))
8. [08 — Suggestion Engine](08-suggestion-engine.md) ([Diagram 14](diagrams/14-suggestion-engine.mmd), [15](diagrams/15-rule-vs-ai-suggestion.mmd))
9. [09 — Finding Data Model](09-finding-data-model.md) ([Diagram 17](diagrams/17-finding-lifecycle.mmd))
10. [10 — End-to-End Sequence](10-end-to-end-sequence.md) ([Diagram 16](diagrams/16-end-to-end-sequence.mmd))
11. [11 — Storage and Caching](11-storage-and-caching.md) ([Diagram 19](diagrams/19-storage-and-caching.mmd))
12. [12 — CLI and Extension](12-cli-and-extension.md) ([Diagram 20](diagrams/20-cli-vscode-integration.mmd), [21](diagrams/21-plugin-architecture.mmd))
13. [13 — Security and Trust](13-security-and-trust.md) ([Diagram 22](diagrams/22-security-trust-boundaries.mmd))
14. [14 — Performance and Concurrency](14-performance.md) ([Diagram 23](diagrams/23-performance-concurrency.mmd))
15. [15 — Architecture Gaps](15-architecture-gaps.md) ([Diagram 18](diagrams/18-error-handling-recovery.mmd))
16. [16 — Future-State Architecture](16-future-state-architecture.md) ([Diagram 24](diagrams/24-future-state-architecture.mmd))
