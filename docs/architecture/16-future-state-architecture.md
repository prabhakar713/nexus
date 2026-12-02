# 16 — Future-State Enterprise Architecture

**Diagram:** [24-future-state-architecture.mmd](diagrams/24-future-state-architecture.mmd)

To evolve NEXUS cleanly without over-engineering, prioritize in this order:
1. **Stable AST Finding Fingerprints (P1):** Compute a normalized AST/scope hash per `Finding` alongside `file:line` so `renderCompareHtml()` and `RegisterItem` track moved findings accurately across edits.
2. **Incremental Content-Hash Scan Cache (P2):** Cache `(fileSha256, ruleSetVersion) -> { findings, unproven }` so unchanged files skip `ts-morph` parsing on repeat runs.
3. **Worker-Thread AST Sharding (P2):** Partition `listSourceFiles()` chunks across `node:worker_threads` for 1,000+ file monorepos while keeping deterministic sorted output.
4. **Built-In Remote Worker CLI (`nexus worker`) (P2):** Connect remote build agents to `POST /api/workers/{register,lease,heartbeat,complete,fail}` on `nexus serve`.
5. **Cross-File Post-Detect Validator (P3):** Optional suppression/polyfilled-global verification pass after `analyseSourceFile()`.
