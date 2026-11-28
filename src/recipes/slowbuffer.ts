import { Node, SyntaxKind, type Identifier, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { addImportCleanup, addUnproven, declaresOwnBuffer, moduleRefOf, norm, resolveIdentifier } from './bind.js';

const BUFFER = 'buffer';

/**
 * new SlowBuffer(n) and SlowBuffer(n) from node:buffer become Buffer.allocUnsafeSlow(n).
 * Confirmed on https://nodejs.org/api/deprecations.html DEP0030 (removed in Node 25, runtime deprecation in Node 24).
 * SAFE: a call or `new` with an argument list whose callee is bound to node:buffer by a named import, a namespace or a require.
 * REVIEW (reported, not rewritten): every site in a file that declares its own Buffer, a destructured require, `new SlowBuffer` without parentheses.
 * UNPROVEN (reported, not rewritten): an undeclared `buffer`, computed access, spread.
 */
export function analyseSlowBuffer(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const text = sf.getFullText();
  const own = declaresOwnBuffer(sf);
  const rewritten = new Set<Node>();
  const locals = new Set<string>();

  sf.forEachDescendant((n) => {
    if (!(Node.isCallExpression(n) || Node.isNewExpression(n))) return;
    const callee = n.getExpression();
    let how: string | null = null;
    if (Node.isIdentifier(callee)) {
      const r = resolveIdentifier(callee as Identifier);
      if (r.kind === 'module' && r.ref.module === BUFFER && r.ref.imported === 'SlowBuffer') how = r.ref.how;
    } else if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'SlowBuffer') {
      const ref = moduleRefOf(callee.getExpression());
      if (ref && ref.module === BUFFER && ref.imported === null) how = ref.confidence === 'SAFE' ? 'namespace' : 'require-not-proven';
    }
    if (how === null) return;
    if (own) { b.left('REVIEW', 'file-declares-own-buffer', n); return; }
    if (how === 'destructured') { b.left('REVIEW', 'destructured-require', n); return; }
    if (how === 'require-not-proven') { b.left('REVIEW', 'require-not-proven', n); return; }
    if (how === 'alias' || how === 'dynamic-import' || how === 'require') { b.left('REVIEW', 'indirect-binding', n); return; }
    if (!/^\s*\(/.test(text.slice(callee.getEnd(), callee.getEnd() + 40))) { b.left('REVIEW', 'new-without-arguments', n); return; }
    b.safe(Node.isIdentifier(callee) ? 'named-import-call' : 'namespace-binding', [{ start: n.getStart(), end: callee.getEnd(), text: 'Buffer.allocUnsafeSlow' }]);
    if (Node.isIdentifier(callee)) { rewritten.add(callee); locals.add(callee.getText()); }
  });

  addImportCleanup(sf, b, { modules: [BUFFER], imported: 'SlowBuffer', rewritten, locals });
  addUnproven(sf, b, BUFFER, ['SlowBuffer']);
  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseSlowBuffer, file, text);
  return { text: r.text, edits: r.edits };
}
