import { Node, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText, type RecipeContext } from '../core/recipe.js';
import { addUnproven, resolveExpression } from './bind.js';
import { declOf, isReassigned, unwrapExpr } from './t34-common.js';

/** A name that reads like a file descriptor: reported as REVIEW when it cannot be proven (a path variable is the normal case and stays silent). */
const FD_NAME = /^fd\d*$|Fd$|_fd$/;

type FdState = { state: 'proven' } | { state: 'candidate'; reason: string } | null;

/**
 * T34. fs.truncate(fd, ...) and fs.truncateSync(fd, ...) become fs.ftruncate / fs.ftruncateSync when the first argument is PROVEN a file descriptor.
 * DEP0081, End-of-Life in Node 24: truncate with a descriptor throws ERR_INVALID_ARG_TYPE there, and works with a warning on 16 to 22; ftruncate(fd, len, cb)
 * has the same shape and works on every version (experiment e6).
 * Proof of a descriptor, from one file: an integer literal; a `const` initialised by fs.openSync(...); or the second parameter of the callback passed LAST to
 * fs.open(path, flags, cb) that nothing assigns to. `fs` must be a binding of node:fs (not fs/promises, whose truncate takes a path).
 * SAFE only in namespace form: `<fs binding>.truncate(...)`. The edit renames the property only.
 * REVIEW (reported, not rewritten): a `let`/`var` initialised by openSync, a callback parameter that is reassigned, an identifier or `.fd` property whose name reads
 * like a descriptor but is not proven, a proven descriptor passed to a named import, a destructured require or a direct require('fs').truncate call.
 * Not reported: a string or template literal (a path), and any other first argument (the normal case: a path).
 */
export function analyseFsTruncateFd(sf: SourceFile, ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const filePath = sf.getFilePath();

  const fsMember = (call: Node, members: string[]): boolean => {
    if (!Node.isCallExpression(call)) return false;
    const r = resolveExpression(call.getExpression());
    return r.kind === 'module' && r.ref.module === 'fs' && r.ref.confidence === 'SAFE' && r.ref.imported !== null && members.includes(r.ref.imported);
  };

  const fdState = (arg: Node): FdState => {
    const a = unwrapExpr(arg);
    if (Node.isNumericLiteral(a)) return /^(0|[1-9]\d*)$/.test(a.getText()) ? { state: 'proven' } : { state: 'candidate', reason: 'fd-literal-not-integer' };
    if (Node.isStringLiteral(a) || Node.isNoSubstitutionTemplateLiteral(a) || Node.isTemplateExpression(a)) return null;
    if (Node.isPropertyAccessExpression(a)) return a.getName() === 'fd' ? { state: 'candidate', reason: 'fd-property-not-proven' } : null;
    if (!Node.isIdentifier(a)) return null;
    const name = a.getText();
    const named: FdState = FD_NAME.test(name) ? { state: 'candidate', reason: 'fd-not-proven' } : null;
    const d = declOf(a);
    if (!d) return named;
    if (Node.isVariableDeclaration(d) && Node.isIdentifier(d.getNameNode())) {
      const init = d.getInitializer() ? unwrapExpr(d.getInitializer()!) : undefined;
      if (!init || !fsMember(init, ['openSync'])) return named;
      const kind = d.getFirstAncestorByKind(SyntaxKind.VariableStatement)?.getDeclarationKind();
      return kind === 'const' ? { state: 'proven' } : { state: 'candidate', reason: 'fd-binding-not-const' };
    }
    if (Node.isParameterDeclaration(d) && Node.isIdentifier(d.getNameNode()) && !d.getInitializer() && !d.getDotDotDotToken()) {
      const fn = d.getParent();
      if (!(Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)) || fn.getParameters()[1] !== d) return named;
      const call = fn.getParent();
      if (!Node.isCallExpression(call) || call.getArguments().at(-1) !== fn || !fsMember(call, ['open'])) return named;
      return isReassigned(sf, d, name) ? { state: 'candidate', reason: 'fd-reassigned' } : { state: 'proven' };
    }
    return named;
  };

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    const r = resolveExpression(callee);
    if (r.kind !== 'module' || r.ref.module !== 'fs' || (r.ref.imported !== 'truncate' && r.ref.imported !== 'truncateSync')) return;
    const args = n.getArguments();
    if (args.length === 0 || Node.isSpreadElement(args[0]!)) { b.left('REVIEW', 'unexpected-arguments', n); return; }
    const fd = fdState(args[0]!);
    let provenByType = false;
    if ((fd === null || fd.state === 'candidate') && ctx?.typeOfExpr) {
      const a = unwrapExpr(args[0]!);
      if (ctx.typeOfExpr(filePath, a.getStart(), a.getEnd()) === 'number') provenByType = true;
    }
    if (!provenByType) {
      if (fd === null) return;
      if (fd.state === 'candidate') { b.left('REVIEW', fd.reason, n); return; }
    }
    if (!Node.isPropertyAccessExpression(callee)) { b.left('REVIEW', r.ref.how === 'destructured' ? 'destructured-require' : 'named-import', n); return; }
    if (!Node.isIdentifier(callee.getExpression())) { b.left('REVIEW', 'direct-require-call', n); return; }
    if (r.ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
    const name = callee.getNameNode();
    b.safe('proven-fd', [{ start: name.getStart(), end: name.getEnd(), text: r.ref.imported === 'truncate' ? 'ftruncate' : 'ftruncateSync' }]);
  });
  addUnproven(sf, b, 'fs', ['truncate', 'truncateSync']);
  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseFsTruncateFd, file, text);
  return { text: r.text, edits: r.edits };
}
