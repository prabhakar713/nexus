# Nexus maturity initiative — low-level design

Status: T95 path and local Git scope planners partially implemented; remaining contracts below are **proposals**, not shipped interfaces. Companion: `NEXUS-MATURITY-HLD.md`.

## 1. Component boundaries

| Component | Current or proposed implementation | Contract |
|---|---|---|
| Coordinator | existing `src/upgrade/engine.ts`; extend via ports, not parallel migration engine | State transitions with explicit prerequisites, cancellation, bounded concurrency and deterministic aggregation |
| Scope planner (T95) | `src/review/planner.ts`, `src/cli/register-review.ts` | Pure relative-path metadata in; candidate hands, counts and coverage status out. No file I/O, model calls, or repository writes. CLI `nexus review plan --file src/payments/transfer.ts --file package.json`. |
| Local PR scope (T95 B) | `src/review/git-scope.ts` | Explicit base/head refs → unique common ancestor → raw tree modes/status and relative paths → aggregate plan. Commit identities and counts only; no source blobs, lazy fetch, rename detection or uncommitted scope. |
| Snapshot access | proposed `src/review/snapshot.ts` plus hardened shared `src/core/files.ts` | Opaque snapshot ID; canonical repo-relative paths; reject symlink escape, protected paths, unsupported formats, oversized files; no raw secret-file opens; record deletion/rename/unknown status without raw content |
| Policy resolver | existing policy and recipe governance modules; proposed shared review policy adapter | Versioned IDs, scoped rule selection, immutable mandatory checks, human sign-off requirement, policy provenance |
| Specialist runner | adapters around existing `src/detect`, `src/deps`, `src/inventory`, `src/enterprise`, `src/healing` | Tasks consume bounded, approved facts; no filesystem writes, shell, network or provider by default; typed result/error with explicit counts |
| Verifier | proposed `src/review/evidence.ts` | Validate snapshot identity, rule ID/version, allowed location/range, truthfulness of evidence and deduplication. Reject stale/out-of-scope evidence and invalid output. No source quotations in persisted reports. |
| Gate | existing upgrade verdict and risk gate, proposed common adapter | Never green from planned/skipped/not-run/unknown, unapproved risk, missing lineage or incomplete required coverage. No model override. |
| Extension | existing VS Code CLI runner and diagnostics | Use structured result and display phase, findings, exclusions, threats and outcomes; explicit trust and cancellation. No third-party product UI. |

## 2. Proposed contract (illustrative TypeScript)

```ts
type CheckState = 'planned' | 'running' | 'passed' | 'failed' | 'skipped' | 'blocked' | 'inconclusive';
type EvidenceState = 'confirmed' | 'refuted' | 'unresolved';
interface ReviewScope {
  schema: 1;
  snapshotId: string;
  baseSnapshotId?: string;
  policyVersion: string;
  mode: 'diff' | 'full' | 'migration';
  files: readonly { id: string; status: 'eligible' | 'excluded' | 'deleted' | 'unreadable'; reasonCode?: string }[];
}
interface Finding {
  schema: 1;
  snapshotId: string;
  ruleId: string;
  ruleVersion: string;
  specialistId: string;
  fileId: string;
  lineStart: number;
  lineEnd: number;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  evidence: EvidenceState;
  category: string;
  reasonCode: string;
  bankingSensitive: boolean;
  requiresHumanApproval: boolean;
}
interface CheckResult {
  checkId: string;
  snapshotId: string;
  state: CheckState;
  expected: number;
  analyzed: number;
  excluded: number;
  errors: number;
  findings: readonly Finding[];
}
```

No untrusted raw model string should become an output message or executable recipe. Public report derives descriptions from vetted reason codes, not free-text source snippets. File ID resolves only within authorized snapshot, never an arbitrary filesystem path. A confirmed static pattern is not proof of exploitability; retain separate confidence/verification and severity. Evidence verifier must recompute deterministic observations using held local snapshot or return unresolved. Snapshot digests must not hash protected secret contents.

## 3. Sequence and fail-closed behavior

```mermaid
sequenceDiagram
  participant U as Nexus UI
  participant C as Coordinator
  participant S as Scope / policy
  participant R as Specialist
  participant V as Verifier
  participant G as Gate
  U->>C: Analyze requested scope
  C->>S: Resolve allowed snapshot and policy
  S-->>C: Snapshot and explicit coverage
  C->>R: Bounded typed task
  R-->>C: Candidate findings or blocked status
  C->>V: Verify candidates against same snapshot
  V-->>C: Confirmed/refuted/unresolved
  C->>G: Verified findings + all check states
  G-->>U: Blocked/inconclusive/eligible-for-approval result
```

Before applying a recipe, revalidate clean Git state, snapshot/hash binding, version applicability, binding resolution and approval. Recompute the expected edit on the actual file; abort stale or conflict. Use existing guarded apply and journal rollback. Post-apply checks are a **separate** snapshot; a dry-run preview is never an applied transformation. Record before/after inventory and runtime checks and prove all mandatory gates on the target runtime. A failed or missing gate does not become passed via a waiver unless an explicit allowed policy produces a distinct accepted-risk state (not green).

## 4. Threat model and tests

- Repository and model output are untrusted; code comments cannot authorize tool usage, new dependencies, file access or policy bypass. Never launch commands extracted from source or prompt.
- Path handling: absolute, traversal, NUL, control, symlink/reparse, invalid UTF-8, excluded directories, device files, oversized files, renamed/deleted paths and time-of-check/time-of-use races. Test on Windows and POSIX.
- Data handling: synthetic protected-file fixtures plus I/O spy prove never opened; marker tests prove no output/log/customer material leaves an authorized boundary. No code or credentials sent to a provider by default. Any external or enterprise-hosted AI provider is opt-in subject to separate security approval and a complete network threat model.
- Contract: tests for absent/duplicate/forged/stale findings, invalid line bounds, mandatory specialist timeout, a partial scan that cannot be clean, and review/validation snapshot mismatch.
- Banking: test integer minor units/decimal precision, currency mismatch, duplicate payment and idempotency, transaction rollback, concurrent updates, event re-delivery and reconciliation on synthetic services. These are review criteria, not assumptions about a bank's business rules.
- Migration: matrix of source/target/recipe version, negative lookalikes, formatting preservation, repeated transform, before/after behavior, API/event/contract equality, peer dependency constraints and native addon compatibility.
- Extension: workspace untrusted, process cancellation, large workspace, malformed CLI report, stale results, no auto-write, packaged VDI smoke and parity with CLI.

## 5. First increment limitations

The metadata planner uses filename/path heuristics only and can miss a banking domain in a generically named file. `requiresHumanApproval: false` is not a business approval. A planned result means only that candidate specialists were selected; `reviewExecuted: false` is always present. The CLI accepts explicitly provided metadata or local Git scope via `nexus review pr . --base main --head HEAD`. No remote PR metadata or VS Code integration yet. Git support requires the offline guard and complete local history; rename is represented as delete/add. Nonregular modes and ambiguous names produce incomplete scope; existing Git configuration trust boundary remains a release audit item. It does not validate filesystem paths or their content; the future snapshot service must enforce that boundary. Unsupported or protected inputs produce incomplete results without echoing identity. No external dependencies introduced.
