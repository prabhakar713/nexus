# NEXUS Knowledge Freshness Model

Implemented in [freshness.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/intelligence/freshness.ts) (`evaluateKnowledgeFreshness`):

| State | Trigger Condition | Action Required |
|---|---|---|
| `current` | Approved and within `maxAgeDays` (`180`) window | No |
| `needs-review` | `reviewStatus === 'pending-review'` | Yes |
| `stale` | `retrievedAt` older than `maxAgeDays` | Yes |
| `conflicting` | `reviewStatus === 'conflicted'` or `conflictWithIds.length > 0` | Yes |
| `unsupported` | All `affectedMajors` outside supported set (`14,16,18,20,22,24`) | No |
| `deprecated` | `changeKind === 'deprecated'` within active window | No |

Historical records are preserved and never deleted automatically.
