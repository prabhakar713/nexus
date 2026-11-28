import { Node, type CallExpression, type Identifier, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { addUnproven, moduleRefOf, resolveIdentifier } from './bind.js';
import { outerParent } from './t35-common.js';

/**
 * T35 nexus.add-new-to-node-classes: zlib.Gzip(), repl.REPLServer(), http.Agent() called without `new` -> with `new`
 * (DEP0184 zlib classes, DEP0185 repl classes, DEP0195 http classes).
 *
 * The classes below carry an `instanceof` guard (`if (!(this instanceof X)) return new X(...)`), so `new X(...)` is the same call. EXECUTED on Node 24.22.3:
 * Gzip, Gunzip, Deflate, DeflateRaw, Inflate, InflateRaw, Unzip and http.Agent called without new return an instance of the class, and so does repl.REPLServer.
 * `repl.Recoverable(err)` is NOT in this list although the catalogue prototype names it: executed on Node 24 it returns undefined, so adding `new` would change the result.
 * `zlib.Zlib` is not exported by node:zlib, so it is not listed either.
 *
 * SAFE: `<ns>.<Class>(args)` where <ns> is a plain identifier bound to node:zlib / node:repl / node:http (default import, namespace import, require, const alias).
 * REVIEW (reported, not rewritten): named import or destructured require of the class, a direct `require('zlib').Gzip()` (`new require('zlib').Gzip()` parses differently),
 * an optional call or optional chain, a call used as the callee of `new`, a require that is not proven to be Node's, repl.Recoverable.
 */
const SAFE_TABLE: Record<string, string[]> = {
  zlib: ['Gzip', 'Gunzip', 'Deflate', 'DeflateRaw', 'Inflate', 'InflateRaw', 'Unzip'],
  repl: ['REPLServer'],
  http: ['Agent'],
};
/** Classes that exist but whose call without `new` is not equivalent to `new`: always REVIEW. */
const REVIEW_TABLE: Record<string, string[]> = { repl: ['Recoverable'] };

const MODULES = Object.keys(SAFE_TABLE);
const knows = (module: string, member: string): boolean => (SAFE_TABLE[module]?.includes(member) ?? false) || (REVIEW_TABLE[module]?.includes(member) ?? false);

export function analyseAddNewToNodeClasses(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  const judge = (call: CallExpression, module: string, member: string, form: 'namespace' | 'named' | 'destructured' | 'indirect' | 'direct', confidence: string): void => {
    if (form === 'named') { b.left('REVIEW', 'named-import', call); return; }
    if (form === 'destructured') { b.left('REVIEW', 'destructured-require', call); return; }
    if (form === 'indirect') { b.left('REVIEW', 'indirect-binding', call); return; }
    if (form === 'direct') { b.left('REVIEW', 'direct-require-call', call); return; }
    if (confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', call); return; }
    if (!SAFE_TABLE[module]?.includes(member)) { b.left('REVIEW', 'no-new-guard-not-equivalent', call); return; }
    const callee = call.getExpression();
    if (call.hasQuestionDotToken() || (Node.isPropertyAccessExpression(callee) && callee.hasQuestionDotToken())) { b.left('REVIEW', 'optional-call', call); return; }
    const parent = outerParent(call);
    if (parent && Node.isNewExpression(parent)) { b.left('REVIEW', 'call-is-new-callee', call); return; }
    b.safe('call-without-new', [{ start: call.getStart(), end: call.getStart(), text: 'new ' }]);
  };

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (Node.isPropertyAccessExpression(callee)) {
      const member = callee.getName();
      const obj = callee.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.imported !== null || !MODULES.includes(ref.module) || !knows(ref.module, member)) return;
      judge(n, ref.module, member, Node.isIdentifier(obj) ? 'namespace' : 'direct', ref.confidence);
      return;
    }
    if (Node.isIdentifier(callee)) {
      const r = resolveIdentifier(callee as Identifier);
      if (r.kind !== 'module' || r.ref.imported === null || !MODULES.includes(r.ref.module) || !knows(r.ref.module, r.ref.imported)) return;
      judge(n, r.ref.module, r.ref.imported, r.ref.how === 'import-specifier' ? 'named' : r.ref.how === 'destructured' ? 'destructured' : 'indirect', r.ref.confidence);
    }
  });

  for (const m of MODULES) addUnproven(sf, b, m, [...(SAFE_TABLE[m] ?? []), ...(REVIEW_TABLE[m] ?? [])]);
  return b.sites;
}
