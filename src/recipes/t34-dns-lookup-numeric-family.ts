import { Node, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText, type RecipeContext } from '../core/recipe.js';
import { resolveExpression } from './bind.js';
import { staticString } from '../core/binding.js';
import { unwrapExpr } from './t34-common.js';

/**
 * T34. dns.lookup(host, { family: '4' }) becomes { family: 4 } (and '6' becomes 6). DEP0153, End-of-Life in Node 18: lookup no longer coerces option
 * types, so a digit string throws ERR_INVALID_ARG_VALUE on 18, 20, 22 and 24, while 14 and 16 coerce it to the same number (experiment e6; 'family' is
 * documented as 4, 6 or 0, the strings 'IPv4' and 'IPv6' as legacy aliases).
 * SAFE: `family` is a plain property of an object literal passed as the SECOND argument of lookup from node:dns or node:dns/promises (proven by binding: any import,
 * require or const alias form, because only the value of the literal changes), and its value is exactly the string literal "4" or "6".
 * REVIEW (reported, not rewritten): another digit-like string ("0", "04", " 4"), whose meaning on 14/16 is a coercion the catalogue does not claim.
 * Not reported: "IPv4" and "IPv6" (valid on every version), a numeric family, a family that is not a literal (the config case, detect rule NX-R032), net.connect and other APIs.
 */
export function analyseDnsLookupNumericFamily(sf: SourceFile, _ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const r = resolveExpression(n.getExpression());
    if (r.kind !== 'module' || r.ref.confidence !== 'SAFE' || (r.ref.module !== 'dns' && r.ref.module !== 'dns/promises') || r.ref.imported !== 'lookup') return;
    const arg = n.getArguments()[1];
    const opts = arg ? unwrapExpr(arg) : undefined;
    if (!opts || !Node.isObjectLiteralExpression(opts)) return;
    for (const p of opts.getProperties()) {
      if (!Node.isPropertyAssignment(p)) continue;
      const nameNode = p.getNameNode();
      const key = Node.isIdentifier(nameNode) ? nameNode.getText() : staticString(nameNode);
      if (key !== 'family') continue;
      const v = p.getInitializer();
      const s = v ? staticString(v) : null;
      if (!v || s === null) continue;
      if (s === '4' || s === '6') b.safe('numeric-string-family', [{ start: v.getStart(), end: v.getEnd(), text: s }]);
      else if (/^\s*\d+\s*$/.test(s)) b.left('REVIEW', 'family-string-not-4-or-6', v);
    }
  });
  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseDnsLookupNumericFamily, file, text);
  return { text: r.text, edits: r.edits };
}
