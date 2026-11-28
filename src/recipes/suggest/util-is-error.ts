import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { moduleRefOf, resolveIdentifier } from '../bind.js';
import { review } from './common.js';

/**
 * nexus.suggest.util-is-error (T37, DEP0048, removed in Node 23): util.isError(x) -> x instanceof Error.
 * NOT an automatic rewrite (REJECTED R04): util.isError is true for any object whose toString tag is [object Error] (cross-realm errors from vm or Jest too),
 * `instanceof Error` is false for those, and Error.isError (Node 24 only) is not identical either. A human chooses; the proposal is the instanceof form.
 * Proposed for a call with exactly one plain argument on a util that is bound to node:util (namespace, default, require, alias, or a named import called directly).
 */
const NOTE = 'util.isError was removed in Node 23. x instanceof Error is NOT identical: util.isError was also true for an object whose toString tag is [object Error], including errors from another realm (vm, Jest). Error.isError exists only on Node 24 and is not identical either. Decide, then accept or edit by hand.';

/** Argument kinds that can stand directly on the left of `instanceof` without parentheses. */
const TIGHT = new Set<SyntaxKind>([
  SyntaxKind.Identifier, SyntaxKind.PropertyAccessExpression, SyntaxKind.ElementAccessExpression, SyntaxKind.CallExpression,
  SyntaxKind.ThisKeyword, SyntaxKind.ParenthesizedExpression, SyntaxKind.NonNullExpression,
]);
/** Parents in which `a instanceof b` needs no parentheses (it binds tighter than every operator listed for a binary parent). */
const LOOSE_BINARY = new Set<SyntaxKind>([
  SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken, SyntaxKind.CommaToken, SyntaxKind.EqualsToken,
  SyntaxKind.EqualsEqualsToken, SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.AmpersandToken, SyntaxKind.BarToken, SyntaxKind.CaretToken,
]);

function needsParens(call: Node): boolean {
  const p = call.getParent();
  if (!p) return false;
  if (Node.isExpressionStatement(p) || Node.isIfStatement(p) || Node.isWhileStatement(p) || Node.isDoStatement(p) || Node.isReturnStatement(p) || Node.isThrowStatement(p)) return false;
  if (Node.isParenthesizedExpression(p) || Node.isVariableDeclaration(p) || Node.isArrayLiteralExpression(p) || Node.isPropertyAssignment(p) || Node.isTemplateSpan(p) || Node.isJsxExpression(p)) return false;
  if (Node.isConditionalExpression(p) || Node.isForStatement(p)) return false;
  if (Node.isArrowFunction(p) && p.getBody() === call) return false;
  if (Node.isCallExpression(p) && p.getExpression() !== call) return false;
  if (Node.isBinaryExpression(p)) return !LOOSE_BINARY.has(p.getOperatorToken().getKind());
  return true;
}

export function analyseUtilIsError(sf: SourceFile): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  if (!text.includes('isError')) return b.sites; // cheap guard: a named import may be renamed, but then the specifier still says isError
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    let how: 'namespace' | 'named' | 'direct' | null = null;
    let confident = true;
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'isError' && !callee.hasQuestionDotToken()) {
      const obj = callee.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'util' || ref.imported !== null) return;
      how = Node.isIdentifier(obj) ? 'namespace' : 'direct';
      confident = ref.confidence === 'SAFE';
    } else if (Node.isIdentifier(callee) && callee.getText() !== 'undefined') {
      const r = resolveIdentifier(callee);
      if (r.kind !== 'module' || r.ref.module !== 'util' || r.ref.imported !== 'isError') return;
      how = 'named';
      confident = r.ref.confidence === 'SAFE';
    } else return;
    if (how === 'direct') { review(b, 'direct-require-call', n); return; }
    if (!confident) { review(b, 'require-not-proven', n); return; }
    const args = n.getArguments();
    if (args.length !== 1 || Node.isSpreadElement(args[0]!)) { review(b, 'arguments-not-supported', n); return; }
    const arg = args[0]!;
    const before = text.slice(callee.getEnd(), arg.getStart());
    const after = text.slice(arg.getEnd(), n.getEnd());
    if (!/^\s*\(\s*$/.test(before) || !/^\s*,?\s*\)$/.test(after) || n.getTypeArguments().length > 0) { review(b, 'comment-or-type-arguments-in-call', n); return; }
    const operand = text.slice(arg.getStart(), arg.getEnd());
    const op = TIGHT.has(arg.getKind()) ? operand : `(${operand})`;
    const replaced = `${op} instanceof Error`;
    review(b, 'not-equivalent-across-realms', n, {
      edits: [{ start: n.getStart(), end: n.getEnd(), text: needsParens(n) ? `(${replaced})` : replaced }],
      note: NOTE,
    });
  });
  return b.sites;
}
