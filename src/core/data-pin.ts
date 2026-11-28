/**
 * Integrity pin for `data/dependency-compat.json` (SEC-005).
 *
 * The hash lives in this source file. A sidecar `data/dependency-compat.sha256` is also required and must equal this
 * constant. Regenerating the sidecar, or `MANIFEST.sha256`, so it matches a tampered database does not satisfy the pin.
 *
 * Offline limit: someone who rewrites this constant, the database and every manifest together is rewriting NEXUS.
 * A release signature whose key is not in the tree is not available here (see docs/DECISIONS.md).
 */
export const DEPENDENCY_COMPAT_SHA256 = 'b85f69e2db46e70410e68c18f6427183787a8fbed65826be2983e00a67178bd9';
