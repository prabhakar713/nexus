import { Node, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { rewriteText, type RecipeContext } from '../core/recipe.js';
import { analyseUtilFamily, type MemberSpec } from './util-family.js';

/**
 * T34. util.isDate(x) -> util.types.isDate(x) and util.isRegExp(x) -> util.types.isRegExp(x).
 * DEP0047 and DEP0055 (https://nodejs.org/api/deprecations.html#DEP0047), removed in Node 23. util.types exists since Node 10, so the rewrite works on every
 * source version (the catalogue floor is Node 10; recorded as outputFloor 10.0.0).
 * The edit only inserts `types.` after `util.`, so `util` must already be a binding of the whole module (default import, namespace import, require, const alias):
 * a named import or a destructured require has no `types` binding in scope, which would need a new import, so those are REVIEW.
 * SAFE: a call with exactly one non-spread argument whose callee is `<binding of node:util>.isDate` or `.isRegExp`.
 * REVIEW (reported, not rewritten): named import, destructured require, direct require('util').isDate(x), util['isDate'], an assignment target, a call with
 * another number of arguments or a spread, and a use that is not a call (`typeof util.isDate`, `arr.filter(util.isDate)`): a feature test on the
 * removed name would change meaning, so it is a human decision.
 * `x instanceof Date` is NOT the replacement (not equal across realms), and util.types.isDate itself is never touched.
 */
const spec = (member: string): MemberSpec => ({
  rewrite(callee, call, via) {
    if (via === 'named') return { review: 'named-import' };
    if (!call) return { review: 'not-a-call' };
    const args = call.getArguments();
    if (args.length !== 1 || Node.isSpreadElement(args[0]!)) return { review: 'unexpected-arguments' };
    if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== member) return { review: 'unexpected-shape' };
    const name = callee.getNameNode();
    return { reason: 'namespace-binding', edits: [{ start: name.getStart(), end: name.getStart(), text: 'types.' }] };
  },
});

export function analyseUtilIsTypes(sf: SourceFile, _ctx?: RecipeContext): Site[] {
  return analyseUtilFamily(sf, { isDate: spec('isDate'), isRegExp: spec('isRegExp') });
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseUtilIsTypes, file, text);
  return { text: r.text, edits: r.edits };
}
