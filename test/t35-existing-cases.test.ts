import { runCaseFile, type CaseOverride } from './t35-case-runner.js';

/**
 * T35 part 3: the case files of recipes that already exist run against the REGISTERED recipes.
 * Case-file id -> registered recipe id (the catalogue splits util-is-typeof into object / nullish entries, and util-extend-v2 is the amended nexus.util-extend).
 * Overrides are expectations the engine PROVES wrong; every one is recorded in test/catalogue/CASE-CORRECTIONS.md with its evidence.
 */
const MAP: Array<[string, string, Record<string, CaseOverride>?]> = [
  ['nexus.util-is-buffer', 'nexus.util-is-buffer'],
  ['nexus.util-is-object', 'nexus.util-is-typeof', {
    isPrimitive: {
      output: "const util = require('util');\nconst p = x === null || (typeof x !== 'object' && typeof x !== 'function');\nconst q = !(x === null || (typeof x !== 'object' && typeof x !== 'function'));\n",
      note: "CC-1: the engine writes Node's own util.isPrimitive body (Node 16.20.2 lib/util.js, printed with node); the case's Object(x) !== x agrees on 24 values but needs the global Object",
    },
    'Object shadowed: isPrimitive stays REVIEW': {
      kind: 'rewrite',
      output: "const util = require('util');\nconst Object = require('./my-object');\nx === null || (typeof x !== 'object' && typeof x !== 'function');\n",
      edits: 1,
      sites: [],
      note: 'CC-2: the replacement does not read Object, so a shadowed Object cannot change it',
    },
  }],
  ['nexus.util-is-nullish', 'nexus.util-is-typeof'],
  ['nexus.util-is-typeof', 'nexus.util-is-typeof', {
    'two arguments stay REVIEW (the original ignores the second, but a second argument signals the caller thinks it means something)': {
      sites: [{ confidence: 'REVIEW', reason: 'unsupported-arguments' }],
      note: "CC-3: the engine's established reason name is unsupported-arguments (tests, reports); the case spelled it unexpected-arguments",
    },
  }],
  ['nexus.util-is-array', 'nexus.util-is-array'],
  ['nexus.slowbuffer', 'nexus.slowbuffer', {
    basic: {
      kind: 'review',
      sites: [{ confidence: 'REVIEW', reason: 'destructured-require' }],
      note: 'CC-4: a destructured require is REVIEW in every recipe of the util/buffer family (the binding may be a let/var that is reassigned); not a Node fact, a registry-wide safety policy',
    },
  }],
  ['nexus.util-extend-v2', 'nexus.util-extend'],
  ['nexus.fs-access-constants', 'nexus.fs-access-constants'],
  ['nexus.import-assertions-to-attributes', 'nexus.import-assertions-to-attributes'],
];

for (const [caseId, registered, overrides] of MAP) runCaseFile(caseId, registered, overrides);
