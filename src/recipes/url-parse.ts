import { Node, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { moduleRefOf } from './bind.js';

function isAbsoluteHttpLiteral(node: Node): string | null {
  if (!Node.isStringLiteral(node)) return null;
  const val = node.getLiteralText();
  if (/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(val)) return val;
  return null;
}

/**
 * Node.js DEP0169: url.parse() is deprecated in favour of the WHATWG URL API.
 * SAFE only when:
 *   - receiver/callee is provably bound to `url` / `node:url`
 *   - call has exactly 1 argument
 *   - that argument is a literal absolute `http://` or `https://` URL
 * All other calls (relative paths, variables, 2+ args) stay REVIEW.
 */
export function analyseUrlParse(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();

    let isUrlParse = false;
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'parse') {
      const ref = moduleRefOf(callee.getExpression());
      if (ref && ref.module === 'url' && ref.imported === null) isUrlParse = true;
    } else if (Node.isIdentifier(callee)) {
      const ref = moduleRefOf(callee);
      if (ref && ref.module === 'url' && ref.imported === 'parse') isUrlParse = true;
    }
    if (!isUrlParse) return;

    const args = n.getArguments();
    if (args.length === 1 && isAbsoluteHttpLiteral(args[0]!) !== null) {
      b.safe('url-parse-to-whatwg', [
        { start: n.getStart(), end: n.getEnd(), text: `new URL(${args[0]!.getText()})` },
      ]);
      return;
    }

    b.left('REVIEW', 'url-parse-review: url.parse() is deprecated (DEP0169); migrate to new URL(input[, base]) after verifying relative/query semantics.', n);
  });

  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseUrlParse, file, text);
  return { text: r.text, edits: r.edits };
}
