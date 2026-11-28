/**
 * The ONE place Phase 3 imports upstream functions from (T40, SPEC phase 3 section 0.3 and RISKS R-03).
 * The modules re-exported here (binding.ts, files.ts, lockfile.ts, confidence.ts, version.ts, inside.ts) are edited by other workers.
 * When an upstream signature drifts, fix THIS file; every Phase 3 module imports from here and never from those files directly.
 *
 * Every export below exists upstream as of T40 and is checked by test/p3-core-compat.test.ts (arity and behaviour on a tiny input).
 * If a needed function is missing upstream, add an adapter in this file (as staticString-like helpers below) and never edit the upstream file.
 *
 * Note: importing this module loads ts-morph (binding.ts). Modules that only need hashing, egress, roles and so on import those core files directly.
 */
export { buildCoverage, decideVerdict, countByConfidence, weaker, CONFIDENCE_ORDER } from './confidence.js';
export type { Confidence, Coverage, Verdict } from './confidence.js';
export { readSourceFile, listSourceFiles, listMatching, SOURCE_IGNORE, SOURCE_GLOB, MAX_FILE_BYTES } from './files.js';
export type { FileStatus, FileState, SourceRead } from './files.js';
export { resolveExpression, resolveIdentifier, staticString, findUnproven } from './binding.js';
export type { Resolution, ModuleRef, UnprovenReason } from './binding.js';
export { readLockfile } from './lockfile.js';
export type { LockRead, LockPackage } from './lockfile.js';
export { NEXUS_VERSION } from './version.js';
export { isInside } from './inside.js';
