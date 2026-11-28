import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText, type RecipeContext } from '../core/recipe.js';
import { staticString } from '../core/binding.js';
import { addUnproven, resolveExpression, resolveIdentifier } from './bind.js';
import { declOf, unwrapExpr } from './t34-common.js';

/**
 * Is the expression an absolute path, provable from one file? createRequire throws on a relative string; createRequireFromPath accepted it.
 * Proven: the globals __filename and __dirname (undeclared in the file); a string literal starting with "/"; a template that starts with "/" or starts with a proven
 * absolute expression; `proven + x` (a string); path.resolve(...); path.join(proven, ...); path.dirname(proven); url.fileURLToPath(...); and a `const` whose initialiser is proven.
 * A Windows drive literal is NOT proven (relative on POSIX).
 */
function provenAbsolute(expr: Node, depth = 0): boolean {
  if (depth > 5) return false;
  const e = unwrapExpr(expr);
  if (Node.isIdentifier(e)) {
    const r = resolveIdentifier(e);
    if (r.kind === 'global') return r.name === '__filename' || r.name === '__dirname'; // a const alias of the global resolves to the global's name
    const d = declOf(e);
    if (!d || !Node.isVariableDeclaration(d) || !Node.isIdentifier(d.getNameNode()) || d.getFirstAncestorByKind(SyntaxKind.VariableStatement)?.getDeclarationKind() !== 'const') return false;
    const init = d.getInitializer();
    return !!init && provenAbsolute(init, depth + 1);
  }
  const s = staticString(e);
  if (s !== null) return s.startsWith('/');
  if (Node.isTemplateExpression(e)) {
    const head = e.getHead().getLiteralText();
    if (head.length > 0) return head.startsWith('/');
    const first = e.getTemplateSpans()[0];
    return !!first && provenAbsolute(first.getExpression(), depth + 1);
  }
  if (Node.isBinaryExpression(e) && e.getOperatorToken().getKind() === SyntaxKind.PlusToken) return provenAbsolute(e.getLeft(), depth + 1);
  if (Node.isCallExpression(e)) {
    const r = resolveExpression(e.getExpression());
    if (r.kind !== 'module' || r.ref.confidence !== 'SAFE') return false;
    const args = e.getArguments();
    if (args.some((a) => Node.isSpreadElement(a))) return false;
    if (r.ref.module === 'url' && r.ref.imported === 'fileURLToPath') return args.length >= 1;
    if (r.ref.module !== 'path') return false;
    if (r.ref.imported === 'resolve') return true;
    if (r.ref.imported === 'join') return args.length >= 1 && provenAbsolute(args[0]!, depth + 1);
    if (r.ref.imported === 'dirname') return args.length === 1 && provenAbsolute(args[0]!, depth + 1);
  }
  return false;
}

/**
 * T34. module.createRequireFromPath(abs) becomes module.createRequire(abs). DEP0130, removed in Node 16 (TypeError there). Node 14 source
 * (lib/internal/modules/cjs/loader.js, read for the catalogue): createRequire(filename) is createRequireFromPath(filename) for an absolute string, and it
 * rejects a relative string with ERR_INVALID_ARG_VALUE, which createRequireFromPath accepted. So only a provably absolute argument is rewritten.
 * Output floor 12.2.0: createRequire was added in Node 12.2.
 * SAFE: exactly one non-spread argument that is provably absolute (see provenAbsolute), called as `<module binding>.createRequireFromPath(...)`, including the
 * direct form require('module').createRequireFromPath(...). The edit renames the property only.
 * REVIEW (reported, not rewritten): any other argument (import.meta.url derived values, a variable, a relative literal), a named import, a destructured require,
 * and module.constructor.createRequireFromPath(...) (the Module class reached through the module object is not proven here).
 */
export function analyseCreateRequireFromPath(sf: SourceFile, _ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'createRequireFromPath') {
      const base = unwrapExpr(callee.getExpression());
      if (Node.isPropertyAccessExpression(base) && base.getName() === 'constructor') {
        const m = unwrapExpr(base.getExpression());
        if (Node.isIdentifier(m) && m.getText() === 'module' && resolveIdentifier(m).kind === 'global') { b.left('REVIEW', 'module-constructor', n); return; }
      }
    }
    const r = resolveExpression(callee);
    if (r.kind !== 'module' || r.ref.module !== 'module' || r.ref.imported !== 'createRequireFromPath') return;
    if (!Node.isPropertyAccessExpression(callee)) { b.left('REVIEW', r.ref.how === 'destructured' ? 'destructured-require' : 'named-import', n); return; }
    if (r.ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
    const args = n.getArguments();
    if (args.length !== 1 || Node.isSpreadElement(args[0]!) || !provenAbsolute(args[0]!)) { b.left('REVIEW', 'argument-not-provably-absolute', n); return; }
    const name = callee.getNameNode();
    b.safe('absolute-argument', [{ start: name.getStart(), end: name.getEnd(), text: 'createRequire' }]);
  });
  addUnproven(sf, b, 'module', ['createRequireFromPath']);
  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseCreateRequireFromPath, file, text);
  return { text: r.text, edits: r.edits };
}
