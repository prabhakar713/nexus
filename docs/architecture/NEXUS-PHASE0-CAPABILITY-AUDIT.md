# Nexus Phase 0 — capability and gap audit

**Snapshot:** baseline Git `7eea3abaf0e8d35aab86af0e790c3d1dc44d86e4` (1 January 2027), with uncommitted T95 metadata-only review work on `feat/nexus-code-review`. **Audit scope:** tracked source/extension/test/document inventory, targeted inspection of interfaces and implementation seams, and selected synthetic tests. This is the first audit pass, not a full semantic read of every file or a production-readiness assessment. No live bank repository, model endpoint, real remote PR, protected environment file or production system was accessed for this audit. No upstream implementation was imported.

## 1. Reproducible baseline inventory

| Item | Count at baseline | Measurement |
|---|---:|---|
| Tracked files | 1,572 | `git ls-files` |
| Tracked source files | 492 | `git ls-files src` |
| Tracked test-tree files (including fixtures) | 453 | `git ls-files test` |
| Tracked documentation files | 373 | `git ls-files docs` |
| Tracked VS Code extension files | 6 | `git ls-files vscode-extension` |
| Current top-level test files | 269 | `find test -maxdepth 1 -name '*.test.ts'` |
| VS Code contributed commands | 17 | extension manifest `contributes.commands` |
| Node runtime for audit | 24.24.0 | `node -v` |
| npm runtime for audit | 11.21.3 | `npm -v` |

The tracked test-tree count is not a test case count. The top-level test inventory excludes nested tests and includes uncommitted T95 tests; it is not evidence that all tests passed. Baseline Git index remains unchanged. The 65 detector rules, 25 core code recipes, 8 core config recipes and 12 suggestions are checked by `test/catalogue-counts.test.ts`; opt-in recipes are not included in those core counts.

## 2. Capability inventory — 24 intended hands

**Present** = implementation seam identified, not qualification. **Partial** = adjacent implementation exists but requested product scope is not established. **Unproven** = no dedicated implementation established by targeted inspection; do not equate a search miss with proof of absence. P0 = safety blocker, P1 = foundation or priority product capability, P2 = later expansion. A hand is a logical capability; share existing engines rather than instantiate one LLM per hand.

| Hand | Current evidence (relative to repository) | Initial status | Main gap / next proof | Priority |
|---|---|---|---|---|
| 01 Migration | `src/upgrade/engine.ts`, `src/detect/index.ts`, `src/recipes/all.ts`, `test/upgrade-verdict.test.ts` | Present; qualification pending | Version/runtime matrix, semantic equivalence, coverage by rule and baseline | P0/P1 |
| 02 Code review | `src/core/fix-history.ts`, `vscode-extension/extension.js`; draft `src/review/planner.ts` | Partial | Actual read-only generic review, stable findings, boundary-safe evidence, independent verification | P1 |
| 03 Security | `src/enterprise/banking-security.ts`, `src/enterprise/supply-chain.ts`, `src/security/repo-guard.ts` | Present; P0 policy defect | Secret-file isolation, validated SAST/SCA controls, precision/recall and redaction | P0 |
| 04 Banking | `src/deps/banking-profile.ts`, `src/enterprise/risk-gates.ts`, `src/recipes/governance.ts` | Partial | Business invariant fixtures (money, idempotency, ordering), domain classification and approval evidence | P0/P1 |
| 05 Architecture | `src/intelligence/module-graph.ts`, `src/ai/project-understanding.ts`, `src/visuals/generators.ts` | Partial | Snapshot-bound architecture, drift, multi-service blast radius and verified coverage | P2 |
| 06 Dependencies | `src/deps/graph.ts`, `src/deps/planner.ts`, `src/core/lockfile.ts`, `src/core/dependency-compat.ts` | Present; qualification pending | Advisory/data freshness, peer/engine resolution, reachable risks, registry/lock matrix | P1 |
| 07 Testing | `src/commands/test-gen.ts`, `src/baseline/`, `src/healing/validation-pipeline.ts` | Present; P0 truth defect | Explicit not-run states, independently executed contracts, mutation tests and baseline | P0/P1 |
| 08 Performance | `src/enterprise/benchmark.ts`, `src/runtime/regression.ts`, `test/benchmark-regression.test.ts` | Partial | Repeatable controlled performance tests, event-loop, resource leak and behavioral benchmarks | P2 |
| 09 API | `src/inventory/`, `src/intelligence/infra-db-analyzer.ts`, `src/org/contracts.ts` | Partial | Changed API schemas/auth/error semantics, explicit unsupported surfaces, baseline contracts | P1 |
| 10 Database | `src/intelligence/infra-db-analyzer.ts`, `src/deps/banking-profile.ts` | Partial | Synthetic concurrency, transaction, precision and query behavior, no live DB access | P2 |
| 11 Events | `src/intelligence/kafka-analyzer.ts`, `src/inventory/`, `test/phase3-node24-api-kafka.test.ts` | Partial | Message/schema contract changes; ordering, retries and deduplication remain review-only until proven | P1 |
| 12 Infrastructure | `src/enterprise/deployment.ts`, `src/scanner/`, `src/recipes/config/`, `src/enterprise/cicd.ts` | Present; qualification pending | OpenShift/Helm/service mesh compatibility fixtures and actual target runtime verification | P1 |
| 13 Observability | `src/enterprise/observability.ts`, `src/observability/telemetry.ts` | Partial | Offline logging, PII safety, trace/correlation regression and no telemetry egress | P2 |
| 14 Self-healing | `src/healing/auto-repair.ts`, `src/healing/fix-workflow.ts`, `src/ai/correction-loop.ts` | Partial | Bounded attempts, stale snapshot refusal, evidence after apply, never autonomous banking changes | P1 |
| 15 Governance | `src/enterprise/compliance-governance.ts`, `src/control-plane/rbac.ts`, `src/control-plane/recipe-governance-store.ts` | Present; qualification pending | Immutable policy semantics, true approval propagation and separation of duties across all surfaces | P0 |
| 16 Knowledge | `src/kb/`, `src/memory/`, `src/ai/retrieval.ts`, `src/intelligence/freshness.ts` | Partial | Source provenance/version, freshness, permission-aware retrieval and offline learning governance | P1 |
| 17 PR review | `src/control-plane/git-pr.ts`, `src/enterprise/cicd.ts`, `src/core/fix-history.ts`, draft `src/review/` | Partial; no full PR reviewer established | Local Git base/head scope, snapshot binding, verified incremental findings, local reports, approved adapters only | P0/P1 |
| 18 Code generation | `src/ai/fix-generator.ts`, `src/commands/test-gen.ts`, `src/intelligence/recipe-factory.ts` | Partial | Scoped suggestions with schema, policy and regression verification; no general autonomous writes | P2 |
| 19 Refactoring | `src/recipes/all.ts`, `src/core/runner.ts`, `src/core/apply.ts` | Present; qualification pending | Binding and behavioral proof per recipe, negative fixtures and no unapproved business changes | P1 |
| 20 Debugging | `src/healing/diagnostics.ts`, `src/healing/failure-classifier.ts`, `src/runtime/verifier.ts` | Partial | Reproducible failure roots, bounded authorized runtime probes, proof of fix without leaking source | P2 |
| 21 Documentation | `src/visuals/`, `src/core/html-report.ts`, `src/commands/report.ts` | Partial | Verified architecture/document generation, line/file provenance, report data policy | P1 |
| 22 Release | `src/enterprise/deployment.ts`, `src/enterprise/attestation.ts`, `src/enterprise/evidence-pack.ts` | Partial | Unified release verdict tied to target artifact and independent checks; never deploy or auto-merge | P1 |
| 23 Incident | `src/intelligence/failure-intelligence.ts`, `src/healing/diagnostics.ts` | Partial | Separate incident timeline and diagnosis from migration failures; sanitized synthetic telemetry only | P2 |
| 24 Technical debt | `src/detect/`, `src/intelligence/recipe-health.ts`, `src/portfolio/prioritizer.ts` | Partial | Stable debt taxonomy, impact and effort evidence, remediation tracking; no uncalibrated score | P2 |

This table maps every proposed capability to primary seams; it is not a claim that every feature under those hands is present. More detailed inspection is required for each hand before implementation and qualification.

## 3. Confirmed source-level defects and risk candidates

Locations are working-tree line anchors; use symbols when lines move. All are static observations or policy conflicts, not observed exploitation. No sensitive values or source snippets are reproduced here.

| ID | Severity / disposition | Evidence | Required regression acceptance |
|---|---|---|---|
| NX-AUD-001 | P0 confirmed direct policy conflict | `src/enterprise/banking-security.ts:162–166` opens protected environment files | I/O spy proves protected paths never opened; excluded scope explicitly reported; retain TLS checks from approved evidence paths only |
| NX-AUD-002 | P0 confirmed contract mismatch | `src/ai/agents.ts:99,110` reports transformation complete after preview | Dry-run can never return applied or validated migration; post-apply requires matching artifact identity |
| NX-AUD-003 | P0 confirmed conflicting status | `src/healing/validation-pipeline.ts:194,264,280,404,425` defaults skipped booleans true and separately evaluates mandatory not-run status | Mandatory skipped stage produces blocked/inconclusive across CLI, agent output and UI; no success flag when mandatory evidence absent |
| NX-AUD-004 | P0 confirmed risky default | `src/healing/validation-pipeline.ts:340` sends zero unapproved banking domains to quality gate without deriving approvals there | No approval assumed; unknown or unmet domain approval blocks relevant write and release |
| NX-AUD-005 | P0 confirmed report-policy conflict | `src/core/fix-history.ts:81,170,540`; `src/commands/report.ts:103,116`; `src/core/html-report.ts:322–325` capture/persist/render source context, and construct AI recheck prompt | Reports and prompts contain only approved evidence metadata; never persist/emit raw source or secrets; synthetic canary and output-boundary tests; review existing history files without opening real customer data |
| NX-AUD-006 | P0 confirmed unsafe branch primitive | `src/control-plane/git-pr.ts:90,146` uses reset-capable branch creation rather than refusing existing branches; no clean-tree assertion visible in those methods | Existing branch pointer and dirty worktree unchanged; new branch from verified clean snapshot only via explicit permission; no push/merge |
| NX-AUD-007 | P0 security design review required | `src/control-plane/git-pr.ts:82,103,138,160` configurable remote destination and direct HTTP calls; `src/ai/provider.ts:163,231` optional remote provider | Do not enable in banking until approved allowlist/transport/data contract, redirect refusal, timeouts and no unauthorized egress verified. Existing remote code is not a new research dependency. |
| NX-AUD-008 | P0 execution-consent review required | `src/healing/validation-pipeline.ts:280–291` runtime probe depends on entry argument, independent of script opt-in | Prove explicit runtime execution authorization; no execution in static-only analysis; synthetic sandbox tests |
| NX-AUD-009 | P1 qualification/test environment | T14 Windows gap; prior full suite failed environment-dependent missing identity test and absolute startup timing check | Isolated synthetic Git identity, no weakened assertions, repeat on target Windows/Node 24 and controlled timing host |

No audit issue is fixed by recording it. NX-AUD-001 and NX-AUD-005 identify policies that conflict with existing tests expecting environment-derived findings and source snippets; changes require explicit corrective steps, not deleting tests. NX-AUD-004 needs a defined approval authority; NX-AUD-007 requires organizational security approval before enabling network use. No new external calls are authorized by this report.

## 4. PR intelligence decision — review is not PR creation

Existing `GitProvider`/`MockGitProvider`/GitHub and GitLab classes in `src/control-plane/git-pr.ts` are about branch/PR creation; `src/enterprise/cicd.ts` formats migration reports and templates; `nexus.reviewFixes` inside VS Code shows migration fix history. These do not establish a diff-scoped reviewer. T95 CLI is only path-metadata planning, `reviewExecuted: false`.

Recommended incremental product design, with no new transport in offline mode:

1. **Read-only local scope:** explicit base/head commit IDs, index/worktree scope as separate modes; refuse missing/shallow base; no automatic fetch, checkout, or write. Preserve added/deleted/renamed evidence and protected-file exclusion.
2. **Snapshot and policy:** immutable scope IDs, source/target digests only for approved content, bounded metadata, explicit unknown coverage, safe Git adapter and canonical paths. No raw diff in logs or reports.
3. **Deterministic review execution:** share existing detection, dependency, security and contract adapters after P0 remediation; result states planned/running/blocked/inconclusive/passed/failed; preserve rule provenance and risk domain.
4. **Independent verifier:** check line/range and evidence against same snapshot, reject hallucinated/out-of-scope/stale findings, separate confirmed static evidence from exploitability and business risk.
5. **Incremental review lifecycle:** stable finding identity, scope invalidation, resolved/reopened states, dedup and suppression with reviewer reason, policy-version changes trigger reevaluation.
6. **UI and outputs:** CLI and VS Code use same JSON schema; local PR summary and file/line annotations; preview the report without posting; user-initiated export only. Effective gate is eligible for human approval or blocked/inconclusive, never automatic merge.
7. **Approved remote integration (later):** same core behind isolated adapter, least-privileged identity, repository-scoped authorization and egress review; webhooks/PR comments and remote writes disabled until authorized. No GitHub/GitLab/Bitbucket/Azure/Gerrit functionality promised until tested.

Verification corpus: synthetic repositories with staged, unstaged, untracked, committed, deleted, renamed and binary/oversized changes; malformed refs; stale heads; shallow histories; protected paths; cross-service dependencies; missing tests; unchanged findings, duplicate findings and new security violations; review replay with identical snapshot/policy; no writes and no egress; extension trust and cancellation. Track true/false positives and negatives separately per specialist with independently labeled cases.

## 5. Sequenced implementation backlog

These are proposed work items, not marked done in the repository task list. T95 remains in progress and T14 remains blocked; do not mix unrelated changes or commit unverified work. Start each item with a failing regression fixture, implement minimum fix, then full verify and explicit documentation.

| Order | Work item | Acceptance / dependency |
|---:|---|---|
| 0 | Restore T95 full verification and review audit evidence | Preserve original branch, document full result; no weakened tests |
| 1 | NX-AUD-001 protected file boundary | No protected-file open; explicit coverage; test policy correction separately |
| 2 | NX-AUD-005 source snippet / report boundary | Zero raw code or canary egress in report/fix-history/recheck; review compatibility with existing feature |
| 3 | NX-AUD-002/003/008 validation truth and consent | Distinguish planned, static assessment, actual execution and post-apply; fail-closed status; one fix/task at a time |
| 4 | NX-AUD-004/006 approval and branch safety | Explicit approvals and clean tree; refuse existing branch; test no state mutation |
| 5 | Shared snapshot, scope and policy contracts | Stable identity, protected boundary and stale-scope refusal |
| 6 | Migration quality corpus | Node 14–23 source cases to 24, official evidence, positive/negative/idempotence; target Windows and Linux |
| 7 | Native PR engine local MVP | Core scope, deterministic review adapters, verifier, results and no network |
| 8 | Banking/security/domain hands | Risk-specific synthetic cases; human sign-off, no autochange in banking logic |
| 9 | VS Code, CI and reporting parity | Shared schema, trust, cancellation, no source leak, portable packaging |
| 10 | Other hands and pilot | Measured accuracy and performance, independent security and owner approval |

## 6. What remains unverified

- Complete semantic review of all 492 tracked source files and extension implementation, all test fixtures, generated artifacts, dependencies and legal obligations.
- Full verification of the current feature branch, target Windows/VDI and runtime matrix, real bank repository acceptance, independent security review and external provider authorization.
- Precision/recall and performance benchmarks for every hand, including adversarial and cross-file cases. No scores, rankings or production-readiness claims are inferred from module names or test count.
- All 24 hands' complete detailed requirements, developer workflow and user acceptance metrics. The next phase will freeze requirements and build one validated increment at a time.

## 7. Executed checks for this audit pass

- Focused Vitest run: **11 test files passed, 124 tests passed**, no failures (27.97 s; isolated temporary synthetic Git global/system configuration, two workers). Files: `review-planner`, `review-cli`, `upgrade-verdict`, `upgrade-hops`, `upgrade-safety`, `inventory-surface`, `phase10-fix-review`, `control-plane`, `vscode-extension`, `catalogue-counts`, `undo`. Existing tests use synthetic fixtures. Passing legacy tests do not waive the confirmed policy conflicts described above.
- `npm run verify:docs`: passed, 111 Markdown files checked, zero broken links.
- `git diff --check`: passed. Original baseline clone working tree clean.
- Current full verification: not yet established; earlier retry output from the prior session is unavailable. T95 stays in progress until a new full verification is confirmed.

## 8. File-level audit inventory

`docs/audit/NEXUS-PHASE0-FILE-INVENTORY.tsv` enumerates all 498 tracked source and VS Code extension paths in the accepted baseline. It explicitly marks 15 paths with targeted anchors inspected and 483 as inventory-only for this pass. No whole-file semantic verification is implied. The two uncommitted T95 source files are outside the baseline and are covered by focused reviewer tests.
