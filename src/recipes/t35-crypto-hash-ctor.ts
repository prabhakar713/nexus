import { Node, type CallExpression, type Identifier, type NewExpression, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { addUnproven, moduleRefOf, resolveIdentifier } from './bind.js';

/**
 * T35 nexus.crypto-hash-ctor: new crypto.Hash(a[, o]) -> crypto.createHash(a[, o]); new crypto.Hmac(a, k[, o]) and crypto.Hmac(a, k[, o]) -> crypto.createHmac(...)
 * (DEP0179 Hash constructor, DEP0181 Hmac constructor; runtime deprecations since Node 22). createHash and createHmac construct the same class with the same
 * arguments; the catalogue ran 63 before/after expression pairs on Node 16, 18, 20 and 22 with 0 differences, and `crypto.Hash(x)` called without `new` has an
 * instanceof guard (also re-executed on Node 24.22.3: the three forms return the same digest).
 *
 * SAFE: `[new] <ns>.Hash(...)` / `[new] <ns>.Hmac(...)` where <ns> is a plain identifier bound to node:crypto (default import, namespace import, require, const alias),
 * Hash with 1 or 2 arguments, Hmac with 2 or 3, no spread, and only whitespace between `new` and the callee.
 * REVIEW (reported, not rewritten): a named import or destructured require, a direct require('crypto').Hash(...), a wrong argument count, a spread argument,
 * a class that extends crypto.Hash / crypto.Hmac, a comment between `new` and the callee, a require that is not proven to be Node's.
 */
const FACTORY: Record<string, { name: string; min: number; max: number }> = {
  Hash: { name: 'createHash', min: 1, max: 2 },
  Hmac: { name: 'createHmac', min: 2, max: 3 },
};
const MEMBERS = Object.keys(FACTORY);

export function analyseCryptoHashCtor(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const text = sf.getFullText();

  const judge = (n: CallExpression | NewExpression, callee: Node, member: string, how: string | null, confidence: string): void => {
    if (how === 'named') { b.left('REVIEW', 'named-import', n); return; }
    if (how === 'destructured') { b.left('REVIEW', 'destructured-require', n); return; }
    if (how === 'indirect') { b.left('REVIEW', 'indirect-binding', n); return; }
    if (how === 'direct') { b.left('REVIEW', 'direct-require-call', n); return; }
    if (confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
    if (!Node.isPropertyAccessExpression(callee)) { b.left('REVIEW', 'not-namespace-form', n); return; }
    const spec = FACTORY[member]!;
    const args = n.getArguments();
    if (args.length < spec.min || args.length > spec.max || args.some((a) => Node.isSpreadElement(a))) { b.left('REVIEW', 'unexpected-arguments', n); return; }
    if (callee.hasQuestionDotToken() || (Node.isCallExpression(n) && n.hasQuestionDotToken())) { b.left('REVIEW', 'optional-call', n); return; }
    const edits = [{ start: callee.getNameNode().getStart(), end: callee.getNameNode().getEnd(), text: spec.name }];
    if (Node.isNewExpression(n)) {
      // delete `new` and the whitespace after it; anything else between `new` and the callee (a comment) is REVIEW
      const gap = text.slice(n.getStart(), callee.getStart());
      if (!/^new\s+$/.test(gap)) { b.left('REVIEW', 'comment-after-new', n); return; }
      edits.unshift({ start: n.getStart(), end: callee.getStart(), text: '' });
    }
    b.safe('namespace-binding', edits);
  };

  sf.forEachDescendant((n) => {
    if (Node.isExpressionWithTypeArguments(n)) {
      // class X extends crypto.Hash {} : the base class would change to a factory function
      const e = n.getExpression();
      if (Node.isPropertyAccessExpression(e) && MEMBERS.includes(e.getName())) {
        const ref = moduleRefOf(e.getExpression());
        if (ref && ref.module === 'crypto' && ref.imported === null) b.left('REVIEW', 'subclass', n);
      }
      return;
    }
    if (!(Node.isCallExpression(n) || Node.isNewExpression(n))) return;
    const callee = n.getExpression();
    if (Node.isPropertyAccessExpression(callee) && MEMBERS.includes(callee.getName())) {
      const obj = callee.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'crypto' || ref.imported !== null) return;
      judge(n, callee, callee.getName(), Node.isIdentifier(obj) ? null : 'direct', ref.confidence);
      return;
    }
    if (Node.isIdentifier(callee)) {
      const r = resolveIdentifier(callee as Identifier);
      if (r.kind !== 'module' || r.ref.module !== 'crypto' || r.ref.imported === null || !MEMBERS.includes(r.ref.imported)) return;
      judge(n, callee, r.ref.imported, r.ref.how === 'import-specifier' ? 'named' : r.ref.how === 'destructured' ? 'destructured' : 'indirect', r.ref.confidence);
    }
  });

  addUnproven(sf, b, 'crypto', MEMBERS);
  return b.sites;
}
