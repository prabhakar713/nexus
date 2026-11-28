import type { SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { declaresOwnBuffer } from './bind.js';
import { analyseUtilFamily, type MemberSpec } from './util-family.js';

const SPEC: MemberSpec = {
  rewrite(callee, _call, via) {
    return { reason: via === 'named' ? 'named-import-call' : 'namespace-binding', edits: [{ start: callee.getStart(), end: callee.getEnd(), text: 'Buffer.isBuffer' }] };
  },
};

/**
 * util.isBuffer(x) -> Buffer.isBuffer(x). DEP0049, End-of-Life in Node 23 (https://nodejs.org/api/deprecations.html#DEP0049).
 * The research record (coverage-matrix CM-032) states that util.isBuffer was implemented as Buffer.isBuffer, so the call is a pure rename.
 * SAFE: `util.isBuffer` bound to node:util (default, namespace, require, const alias) and a call of a named import.
 * REVIEW (reported, not rewritten): a file that declares its own `Buffer` (the replacement would bind to it), destructured require, util['isBuffer'],
 * a named import used as a value, an assignment target, a direct require('util').isBuffer.
 */
export function analyseUtilIsBuffer(sf: SourceFile): Site[] {
  return analyseUtilFamily(sf, { isBuffer: SPEC }, (f) => (declaresOwnBuffer(f) ? 'file-declares-own-buffer' : null));
}

export function runOnText(path: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseUtilIsBuffer, path, text);
  return { text: r.text, edits: r.edits };
}
