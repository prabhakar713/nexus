import { Node, SyntaxKind, type Identifier, type SourceFile } from 'ts-morph';
import { declarationsOf } from '../core/binding.js';
import { isAssignmentTarget } from './bind.js';

/**
 * Small helpers shared by the T34 recipes. Pure functions of one parsed file (no file system, no network).
 */

/** Strip parentheses, `!`, `as`, `satisfies` and <T> assertions: none of them changes the value. */
export function unwrapExpr(n: Node): Node {
  let cur = n;
  for (;;) {
    if (Node.isParenthesizedExpression(cur) || Node.isNonNullExpression(cur) || Node.isAsExpression(cur) || Node.isSatisfiesExpression(cur) || Node.isTypeAssertion(cur)) cur = cur.getExpression();
    else return cur;
  }
}

/** The first declaration the program wrote for an identifier, or undefined (a global, or not resolvable). */
export function declOf(id: Node): Node | undefined {
  return declarationsOf(id)[0];
}

/** True for .ts, .tsx, .mts and .cts (not .d.ts). */
export function isTsFile(sf: SourceFile): boolean {
  const p = sf.getFilePath();
  return /\.(ts|tsx|mts|cts)$/i.test(p) && !/\.d\.(ts|mts|cts)$/i.test(p);
}

/** True when the identifier is written to: assignment, ++/--, a for-in/of target, or a destructuring assignment target. */
export function isWriteTarget(id: Node): boolean {
  if (isAssignmentTarget(id)) return true;
  let cur: Node = id;
  for (;;) {
    const p = cur.getParent();
    if (!p) return false;
    if (Node.isForOfStatement(p) || Node.isForInStatement(p)) return p.getInitializer() === cur;
    if (Node.isArrayLiteralExpression(p) || Node.isSpreadElement(p) || Node.isParenthesizedExpression(p) || Node.isObjectLiteralExpression(p) || Node.isShorthandPropertyAssignment(p)) { cur = p; continue; }
    if (Node.isPropertyAssignment(p) && p.getInitializer() === cur) { cur = p; continue; }
    return isAssignmentTarget(cur);
  }
}

/** Every identifier in the file that refers to `decl` (the declaration node), including shorthand `{ x }` uses. */
export function usesOf(sf: SourceFile, decl: Node, name: string): Identifier[] {
  const out: Identifier[] = [];
  for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (id.getText() !== name) continue;
    const p = id.getParent();
    if (Node.isPropertyAccessExpression(p) && p.getNameNode() === id) continue;
    let target: Node | undefined;
    if (Node.isShorthandPropertyAssignment(p)) {
      target = p.getValueSymbol()?.getDeclarations().find((d) => !d.getSourceFile().isDeclarationFile() && !Node.isIdentifier(d));
    } else {
      target = declOf(id);
    }
    if (target === decl) out.push(id);
  }
  return out;
}

/** True when some use of the declaration is written to (so the binding cannot be proven to hold its initial value). */
export function isReassigned(sf: SourceFile, decl: Node, name: string): boolean {
  return usesOf(sf, decl, name).some((id) => isWriteTarget(id));
}
