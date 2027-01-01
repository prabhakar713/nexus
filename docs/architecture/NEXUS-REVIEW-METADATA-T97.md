# Nexus metadata-only review boundary — T97 increments A, B and C

## HLD

```mermaid
flowchart TD
  F[Local finding / transient diff] --> P[Metadata projection and scope checks]
  P --> H[New metadata-only history]
  P --> R[Projected HTML and JSON fix entries]
  P --> A[Metadata-only recheck request]
  L[Legacy history files] --> X[Not opened or migrated]
  V[VS Code review panel] --> P
  V --> C[Read-only CLI scan refresh]
  C --> P
```

## LLD

Core `projectFixHistoryEntry` projects an allowlist of ID, timestamp, rule identifier, relative path and line, fixed issue description, known actor and status, safe changed-file paths, change-observed indicator and fixed recheck-event metadata. Unknown or malformed location/identity or protected paths are rejected; arbitrary text and snippets are discarded. A strict egress check is applied to paths, not used as a substitute for typed projection. The path allowlist is deliberately conservative (ASCII paths); unsupported paths cannot be reviewed from this history and need the future common metadata contract. `projectFinding` strips arbitrary finding messages from baseline records. The renderer projects input again before embedding fix entries in the exported HTML/JSON report payload. The API returns projected records and a metadata-only prompt; no agent is invoked by the endpoint. User-entered free text is not retained, and HTML recheck uses a fixed request without collecting arbitrary text.

Existing raw history files are not opened, rewritten, migrated or removed by core: the new metadata store has separate filenames (`fix-history-metadata.json`, `last-scan-metadata.json`) and retains the existing version-1 envelope. Static symlink/non-regular/oversized store checks are added; they are not a general filesystem sandbox or a complete race-proof guarantee. Git analysis is ephemeral and limited to explicitly safe relative paths, no whole-repository fallback when an explicit selection is empty. Existing HEAD detection and line mapping remain for compatibility, so permitted local source/diffs are still processed transiently; this change prevents persistence and export, not all source processing. Finding absence is not independent proof of behavior, and human `verified` state is not a substitute for actual tests.

## Acceptance and outstanding integration

Regression tests seed synthetic raw snippets, arbitrary reviewer text and legacy records; assert the metadata record, baseline, recheck prompt and direct HTML injection omit the marker. Test malformed/unsafe paths, preserve finding discovery and shifted-line behavior, and correct legacy tests whose source-snippet expectations contradicted policy. Increment A left the extension path open; increment B moves that path to the same TypeScript source contract compiled for the CommonJS extension host. The CLI bridge is read-only, rejects incomplete detection as clearance, and does not persist inferred changes. The VS Code panel projects its inputs, stores only explicitly selected review metadata, and uses clipboard-only prompts. Manual acknowledgement is deliberately named separately from runtime evidence. Automatic detection no longer saves a baseline; external discovery can use local Git HEAD and any existing metadata baseline. Do **not** release until full verification is established. Other explicitly requested diff/preview paths, all legacy data, security gate truth and network authorization remain separate work. No production repository or real historical file inspected.

## Increment C — read-only reports and control-plane review

CLI, report builder and HTTP GET call one `buildReviewSnapshot(root, scan)` helper. All callers use a fresh local scan and never persist inferred resolution or baselines. On incomplete coverage, the returned entries are pending (historical acknowledgement remains separate), with explicit `inconclusive` review status. On complete coverage, a resolution additionally needs a recorded local change and an analyzed source file. Deleted, ignored and config-only paths without per-file success evidence remain pending. These signals are not proof of correctness or approval.

HTTP recheck accepts the existing request shape but generates a projected prompt only; adds `persisted: false` and does not update history under read-metrics permissions. Static HTML copies metadata locally, never sends a request or asserts success if clipboard write fails. JSON/HTML carry review status. VS Code fallback displays historical records as pending. Explicit local review actions are still separate; no production authorization or legacy cleanup performed.
