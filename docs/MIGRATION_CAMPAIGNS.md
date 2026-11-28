# Migration Campaigns & Wave Planning

Implemented in `src/control-plane/campaigns.ts` and exposed via `nexus campaign`.

## Wave Ordering
- Shared libraries and upstream dependencies are automatically assigned to earlier waves than their consumers.
- Circular service dependencies are detected and rejected during campaign creation.
- Campaigns support `pause`, `resume`, `cancel`, and `status` transitions without touching repositories outside their approved scope.
