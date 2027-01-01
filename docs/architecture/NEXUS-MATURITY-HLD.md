# Nexus maturity initiative — high-level design and first audit

**Status:** proposed target architecture, not a production-readiness certification. Baseline Git revision `7eea3abaf0e8d35aab86af0e790c3d1dc44d86e4`, assessed 2027-01-01. The product is a VS Code extension and CLI for governed Node.js migration; existing behavior is preserved until isolated changes pass their gates. No live banking service, credentials, production endpoints or actual customer data used.

## 1. Initial implementation audit

| Area | Existing implementation inspected | Finding / priority |
|---|---|---|
| Migration orchestration | `src/upgrade/engine.ts`, `ports.ts`, `verdict.ts` | Strong foundation: stages, hops, dry run, gate-based verdict, injected ports. P1: verify equivalence on real-world public fixtures across runtime versions, interrupted writes and resume. No measured accuracy yet. |
| Detection and transformations | `src/detect/index.ts`, `src/recipes/all.ts`, `src/core/files.ts` | AST, rule registry, binding-aware recipe infrastructure and explicit file-size / encoding skips. P1: establish per-rule precision/recall and per-version applicability, false positives, semantic invariants and cross-file benchmarks; do not increase rule count as a substitute for coverage. |
| Security | `src/enterprise/banking-security.ts` | **P0 confirmed source defect:** directly opens `.env`, `.env.local`, `.env.production`. Violates AGENTS.md. Existing test `test/enterprise-safety.test.ts` expects a finding from a synthetic `.env`; replace that expectation with source/config TLS detection and explicit excluded coverage; add a no-open test. Do not run on bank services until corrected. |
| Analysis and validation | `src/ai/agents.ts`, `src/healing/validation-pipeline.ts` | **P0 confirmed contract mismatch:** coordinator generates only a dry-run preview, then passes `transformationCompleted: true`. Validation uses that flag in its overall result. Fix by separating preflight from post-apply validation and requiring artifact identity. Also currently sends `unapprovedBankingDomains: 0` to the quality gate; determine authoritative approval source rather than assuming zero. In the pipeline, skipped typecheck/lint/tests/build/runtime retain initially true booleans that feed `overallPassed`; the separately computed `migrationStatus` does record mandatory skips as `not-run`. This creates conflicting status surfaces. Unify status and require explicit evidence before reporting a gate passed. Runtime probe is triggered when `runtimeEntry` exists, independently of `executeScripts`; review execution consent before exposing it. |
| Dependency, runtime and inventory | `src/enterprise/supply-chain.ts`, `src/upgrade/engine.ts`, `src/inventory/compare.ts` | Existing capabilities should be reused, not rewritten. P1: compare lock integrity, peer/engine compatibility and API/event contracts before/after, explicitly track advisory freshness, actual Node runtime and missing baselines. Verification emitted a warning that the packaged dependency database was 34 days old (checked 2026-11-28); this is evidence for a freshness indicator, not a vulnerability count. |
| Model provider | `src/ai/provider.ts`, `src/core/egress.ts` | Offline default exists; optional built-in HTTP/CLI transports already exist. P0 security review before enabling any AI on bank source: verify egress controls, host allowlist, redirect handling, timeout/cancellation, budgets and data classification. Current endpoint check and textual redaction are not evidence of a DLP boundary. No new model transport in this increment. |
| UX | `vscode-extension/extension.js`, `vscode-extension/lib/cli-runner.js` | Existing command and diagnostic surfaces. P1: add native review command and use the same reporting contract; trust/cancellation/large workspace tests needed. |
| Portability | `docs/TASKS.md` T14 | Windows/Node 24 cross-platform evidence remains blocked; must be tested on target VDI rather than assumed. |
| Baseline tests | `test/undo.test.ts` | Initial `npm run verify`: 4,326 passed, 42 skipped, 1 failed. Missing-identity test depended on system Git config. Focused rerun with temporary empty `GIT_CONFIG_SYSTEM` passed 6/6; no assertion weakened or machine configuration changed. |

This is a targeted source audit, not a complete line-by-line repository audit. Other existing security paths, dependency advisories, performance and behavior need dedicated inspection. Existing tests are not independent proof of correctness.

## 2. Product architecture

```mermaid
flowchart TD
  UI[VS Code / CLI / CI adapter] --> CO[Shared Nexus coordinator]
  CO --> SC[Scope and snapshot service]
  SC --> POL[Policy and data boundary]
  POL --> IDX[AST, dependency and contract index]
  IDX --> MIG[Migration hand]
  IDX --> REV[Code review hand]
  IDX --> SEC[Security and dependency hand]
  IDX --> BANK[Banking correctness hand]
  IDX --> REL[Runtime, operations and test hand]
  MIG --> EV[Independent evidence verifier]
  REV --> EV
  SEC --> EV
  BANK --> EV
  REL --> EV
  EV --> GATE[Governance and risk gates]
  GATE --> OUT[Unified findings and evidence report]
  GATE --> AP[Explicit approval and guarded change executor]
  AP --> POST[Independent post-change validation]
  POST --> OUT
  POST --> RB[Rollback on failure]
```

Shared core owns repository access, deterministic document identity, AST/index caching, policy decisions and evidence. Hands are narrowly scoped analysis adapters, never independent writers. CLI, VS Code and any CI adapters consume the same versioned JSON schema and policy decisions. No external product names in the UI; required legal notices and provenance must remain intact.

### Specialist capabilities (target, not currently complete)

| Hand | Responsibility | Required evidence |
|---|---|---|
| Migration | Node API/module semantics, runtime hops, native addon ABI, frameworks, manifests and CI pins | Version-specific rules backed by official sources, verified transforms |
| Code review | Correctness, exceptions, concurrency, async behavior, maintainability, performance | Snapshot-bound finding with rule/source, impact and confidence |
| Application security | AuthN/AuthZ, injection, crypto/TLS, deserialization, SSRF and logging/PII | Static candidate verified locally; no secret values in reports |
| Supply chain | CVE/advisory status, licenses, peer/engine/lock integrity, install scripts, SBOM | Pinned dataset date/provenance and actual dependency paths |
| Banking | Precision, currency, rounding, idempotency, ledger invariants, retry/double debit, race conditions | Testable contract or human review; no financial/business-logic autofix |
| Events and data | Kafka ordering, retries, consumer groups, schema compatibility, outbox, transactions, migrations | Before/after contracts and failure-injection test results |
| Infrastructure | Docker, Helm, OpenShift, configuration, probes, CI, secrets references | Approved config metadata, runtime version and policy evidence |
| Validation | Unit/integration/contract/build/runtime/regression | Actual outcome vs baseline, runtime version, skipped/failed reason |
| Governance | Evidence completeness, independent validation and separation of duties | Snapshot digest, rule version, approvals, artifact history |

## 3. Adoption strategy: research, not vendoring approval

Four local upstream clones, exact versions pinned for repeatable research. All are inspected as design references, not included as Nexus dependencies. Verify license, NOTICE, transitive obligations and internal security approval per component before any actual reuse. Upstream components are not claimed as Nexus-authored.

| Repository/revision | Inspected seam | Candidate pattern |
|---|---|---|
| `alibaba/open-code-review` `1781368811e4f3f99ba2af81f01c6e144da7007b` | `internal/reviewtask/pool.go` | Bounded, independently processed review work |
| OpenQodex `656309ad0f4985de97865504a5c9a7b53f2e75e4` | `packages/review/src/evidence-check.ts` and review package layout | Evidence-backed review, incremental scope and separate verification |
| PR-AF `6668b32e1f646105bec54b6d64590b352b4444ec` | `src/pr_af/agents/`, `src/pr_af/evidence.py`, merge-gate tests | Adaptive specialist selection; adversarial reviewer and escalation |
| Saguaro `c051ead53609fd611e4e7c19acc101079b8c100d` | `src/rules/resolution.ts`, `src/rules/scope-discovery.ts` | Scope-aware policy resolution |

Prefer original TypeScript integration in existing Nexus architecture over embedding four competing full applications. Approved optional tools may run in isolated adapter processes only if a benchmark proves the benefit. Offline deterministic mode is the base product, AI is not a requirement to get a report. Model-assisted review requires separate organizational approval, and never alters release gates by itself.

## 4. Delivery order and acceptance

1. Finish metadata-only review planner (T95). Do not market it as review execution.
2. P0 isolation and release truth: no environment files opened, no raw sensitive output, analysis cannot claim post-migration validation, approvals never assumed. Establish common threat model and test spies/canaries.
3. Migration evaluation harness: public/synthetic fixtures across Node 14–23 sources to target 24 including CJS/ESM, TS, dependency and native-addon scenarios; positive, negative and mutation tests; pin rule evidence to official docs. Actual runtime matrix with Windows and Linux.
4. Unified snapshot, rule policy and evidence interfaces; use them for deterministic migration and security findings. Diff-only review plus explicit baseline/full scan mode.
5. Add specialists incrementally using existing AST/dependency/inventory/validation capabilities. Compare verifier-backed precision/recall against a labeled corpus; no unsupported verdict becomes green.
6. Unified VS Code/CLI/CI experience, reproducible evidence bundle and governed approvals. Test cancellation, workspace trust, stale snapshots, malformed output, no egress and VDI installation.
7. Benchmark large monorepos, cross-team migration pilot with approved non-production services, independent security assessment and release gate.

Proposed gate metrics (targets, not measurements): 100% mandatory-gate execution or explicit blocked status; zero secret-file opens and zero egress in offline mode; zero unapproved banking-sensitive mutations; 100% deterministic replay matching given identical snapshot/rule versions; per-category precision, recall and false-negative breakdown against independently labeled data; performance budgets established from measured baselines, not invented. Production readiness requires owner/security sign-off and target platform proof.

## 5. Phase 0 capability register (expanded to 24 hands)

The product capability register, confirmed defect anchors, and proposed execution sequence are maintained in [NEXUS-PHASE0-CAPABILITY-AUDIT.md](NEXUS-PHASE0-CAPABILITY-AUDIT.md). PR review is a distinct capability from migration PR creation and local fix-history review. Existing GitHub/GitLab creation adapters must not be confused with a complete reviewer. Local, read-only PR scope, evidence verification and approval-safe reporting come before any approved remote integration.

### Local PR intake (T95 B implemented, verification pending)

```mermaid
flowchart LR
  R[Explicit local base and head] --> P[Pin commit IDs and unique merge base]
  P --> G[Read raw tree metadata]
  G --> X[Exclude unsafe paths and nonregular modes]
  X --> S[Select specialist hands]
  S --> O[Counts and planned scope only]
```

No remote fetch, merge, patch, model call or review execution. Missing or shallow history fails closed; zero or incomplete scope is not a successful review. Actual findings and evidence verification are later increments.
