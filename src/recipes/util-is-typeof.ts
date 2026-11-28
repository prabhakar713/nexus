import { Node, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { resolveIdentifier } from './bind.js';
import { analyseUtilFamily, type MemberSpec, type Rewrite } from './util-family.js';

/**
 * The removed util.isXxx helpers (Node 23, DEP0045 to DEP0058) that are plain type tests.
 * Each entry gives the replacement as a prefix and a suffix around the argument text, which is never copied or re-printed, so comments
 * and formatting inside the argument stay byte-identical.
 *   form 'single' : one comparison           typeof x === 'string'
 *   form 'and'    : a conjunction            x !== null && typeof x === 'object'
 *   form 'or'     : a disjunction            x === null || x === undefined
 * `dup` forms read the operand twice, so the operand must be a bare identifier or `this` (a property read could run a getter twice).
 */
interface Shape { form: 'single' | 'and' | 'or'; dup: boolean; suffix: (x: string) => string; needsUndefined?: true }
const SHAPES: Record<string, Shape> = {
  isBoolean: { form: 'single', dup: false, suffix: () => " === 'boolean'" },
  isNumber: { form: 'single', dup: false, suffix: () => " === 'number'" },
  isString: { form: 'single', dup: false, suffix: () => " === 'string'" },
  isSymbol: { form: 'single', dup: false, suffix: () => " === 'symbol'" },
  isFunction: { form: 'single', dup: false, suffix: () => " === 'function'" },
  isNull: { form: 'single', dup: false, suffix: () => ' === null' },
  isUndefined: { form: 'single', dup: false, suffix: () => ' === undefined', needsUndefined: true },
  isNullOrUndefined: { form: 'or', dup: true, suffix: (x) => ` === null || ${x} === undefined`, needsUndefined: true },
  isObject: { form: 'and', dup: true, suffix: (x) => ` !== null && typeof ${x} === 'object'` },
  isPrimitive: { form: 'or', dup: true, suffix: (x) => ` === null || (typeof ${x} !== 'object' && typeof ${x} !== 'function')` },
};
// isDate, isError and isRegExp are NOT here: util.isDate/isRegExp/isError use brand checks (util.types) and `isError` also accepts
// objects whose toString tag is "[object Error]". No typeof/instanceof expression is provably the same, so they stay detect-only (NX-R016).
const TYPEOF_PREFIX = new Set(['isBoolean', 'isNumber', 'isString', 'isSymbol', 'isFunction']);
const FAMILY = Object.keys(SHAPES);

const POSTFIX_SAFE = new Set<SyntaxKind>([
  SyntaxKind.Identifier, SyntaxKind.PropertyAccessExpression, SyntaxKind.ElementAccessExpression, SyntaxKind.CallExpression,
  SyntaxKind.ParenthesizedExpression, SyntaxKind.ThisKeyword, SyntaxKind.StringLiteral, SyntaxKind.NumericLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral, SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword, SyntaxKind.NullKeyword,
]);

/**
 * HC-01. A replacement that starts with "(" fuses with the line before it when that line has no semicolon: `let n = 0\n(n === null) && f()` parses as `0(...)`
 * and fails at run time, yet it still parses, so the reparse check cannot catch it. True when the call is the first token of an expression statement
 * and the statement before it is not provably complete (ends with ";", or is a function/class/block-like declaration that ends with "}").
 * The statement is then left as REVIEW 'statement-starts-with-paren' (DECISIONS D-P3-42: REVIEW rather than a leading ";").
 */
const COMPLETE_BY_BRACE = new Set<SyntaxKind>([
  SyntaxKind.FunctionDeclaration, SyntaxKind.ClassDeclaration, SyntaxKind.Block, SyntaxKind.TryStatement, SyntaxKind.SwitchStatement,
  SyntaxKind.EnumDeclaration, SyntaxKind.ModuleDeclaration, SyntaxKind.InterfaceDeclaration,
]);
function startsStatementUnsafely(call: CallExpression): boolean {
  let n: Node = call;
  while (true) {
    const p: Node | undefined = n.getParent();
    if (!p) return false;
    if (Node.isExpressionStatement(p)) { n = p; break; }
    if (p.getStart() !== n.getStart()) return false; // not the leftmost token of the parent: something else comes first
    n = p;
  }
  const prev = n.getPreviousSibling((s) => !Node.isCommentStatement(s));
  if (!prev) return false; // first statement of its block or file: nothing before it to fuse with
  const t = prev.getText();
  if (t.endsWith(';')) return false;
  if (t.endsWith('}') && COMPLETE_BY_BRACE.has(prev.getKind())) return false;
  return true;
}

/** Parents in which the replacement can stand with no parentheses for this form. Anything not listed gets parentheses; that is correct for every position except a statement start (see startsStatementUnsafely). */
function needsParens(call: CallExpression, form: Shape['form']): boolean {
  const p = call.getParent();
  if (!p) return true;
  if (Node.isParenthesizedExpression(p) || Node.isExpressionStatement(p) || Node.isReturnStatement(p) || Node.isThrowStatement(p)) return false;
  if (Node.isVariableDeclaration(p) && p.getInitializer() === call) return false;
  if (Node.isIfStatement(p) || Node.isWhileStatement(p) || Node.isDoStatement(p)) return p.getExpression() !== call;
  if (Node.isConditionalExpression(p)) return false;
  if (Node.isArrayLiteralExpression(p) || Node.isTemplateSpan(p)) return false;
  if (Node.isPropertyAssignment(p) && p.getInitializer() === call) return false;
  if (Node.isArrowFunction(p) && p.getBody() === call) return false;
  if (Node.isCallExpression(p) || Node.isNewExpression(p)) {
    if (p.getExpression() === call) return true;
    // An argument of another family call is rewritten into that call's operand: `typeof typeof x` must not happen.
    if (Node.isCallExpression(p)) {
      const callee = p.getExpression();
      const name = Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
      if (FAMILY.includes(name) || name === 'isBuffer') return true;
    }
    return false;
  }
  if (Node.isBinaryExpression(p)) {
    const op = p.getOperatorToken().getKind();
    if (op === SyntaxKind.EqualsToken && p.getRight() === call) return false;
    if (op === SyntaxKind.AmpersandAmpersandToken) return form === 'or';
    if (op === SyntaxKind.BarBarToken) return false;
    if (op === SyntaxKind.QuestionQuestionToken) return form !== 'single';
  }
  return true;
}

function declaresUndefined(sf: SourceFile): boolean {
  for (const d of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) if (Node.isIdentifier(d.getNameNode()) && d.getName() === 'undefined') return true;
  for (const p of sf.getDescendantsOfKind(SyntaxKind.Parameter)) { const nn = p.getNameNode(); if (Node.isIdentifier(nn) && nn.getText() === 'undefined') return true; }
  for (const f of sf.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) if (f.getName() === 'undefined') return true;
  return false;
}

function make(name: string, undefinedShadowed: boolean): MemberSpec {
  const shape = SHAPES[name]!;
  return {
    rewrite(callee, call, via, text): Rewrite {
      if (!call) return { review: 'used-as-value' };
      if (shape.needsUndefined && undefinedShadowed) return { review: 'file-declares-own-undefined' };
      const args = call.getArguments();
      if (args.length !== 1 || Node.isSpreadElement(args[0]!)) return { review: 'unsupported-arguments' };
      if (call.getTypeArguments().length > 0) return { review: 'unsupported-arguments' };
      const operand = args[0]!;
      const open = callee.getEnd();
      const paren = text.indexOf('(', open);
      if (paren < 0 || !/^\s*$/.test(text.slice(open, paren))) return { review: 'unsupported-call-shape' };
      const before = text.slice(paren + 1, operand.getStart());
      const after = text.slice(operand.getEnd(), call.getEnd() - 1);
      if (text[call.getEnd() - 1] !== ')' || !/^\s*$/.test(before) || !/^\s*$/.test(after)) return { review: 'comment-or-comma-in-call' };
      if (shape.dup && !(Node.isIdentifier(operand) || operand.getKind() === SyntaxKind.ThisKeyword)) return { review: 'operand-read-twice' };
      // T35: an operand that binds looser than the prefix/suffix (x || y, a ? b : c, x as T, an arrow ...) is wrapped in parentheses, which never changes its value.
      // `await e` is a unary expression and needs none. The dup forms only accept a bare identifier or `this`, which need none.
      const wrapOperand = !POSTFIX_SAFE.has(operand.getKind()) && operand.getKind() !== SyntaxKind.AwaitExpression;
      // typeof x never throws for an undeclared x, util.isX(x) does: only a declared identifier keeps the behaviour.
      if (Node.isIdentifier(operand) && !shape.dup && TYPEOF_PREFIX.has(name)) {
        if (resolveIdentifier(operand).kind === 'global') return { review: 'undeclared-operand' };
      }
      const wrap = needsParens(call, shape.form);
      const lead = (wrap ? '(' : '') + (TYPEOF_PREFIX.has(name) ? 'typeof ' : '') + (wrapOperand ? '(' : '');
      if (lead.startsWith('(') && startsStatementUnsafely(call)) return { review: 'statement-starts-with-paren' };
      const trail = (wrapOperand ? ')' : '') + shape.suffix(operand.getText()) + (wrap ? ')' : '');
      return {
        reason: via === 'named' ? 'named-import-call' : 'namespace-binding',
        edits: [
          { start: callee.getStart(), end: operand.getStart(), text: lead },
          { start: operand.getEnd(), end: call.getEnd(), text: trail },
        ],
      };
    },
  };
}

/**
 * util.isString(x) and the other typeof-style helpers removed in Node 23 (DEP0045 to DEP0058) become the typeof/null/undefined test they implemented
 * (research record coverage-matrix CM-033 to CM-038). Rewritten only when:
 *  - exactly one argument, no spread, no comments or trailing comma inside the call;
 *  - the operand is evaluated exactly once in the original, and the same number of times in the result (isNullOrUndefined, isObject and isPrimitive
 *    read it twice, so the operand must be a bare identifier or `this`; any other operand is REVIEW);
 *  - for the typeof forms, a bare identifier operand is declared in the file (typeof of an undeclared name returns "undefined", util.isX would throw);
 *  - the call is parenthesised unless its position makes that unnecessary (see needsParens).
 * isDate, isError and isRegExp are never rewritten.
 */
export function analyseUtilIsTypeof(sf: SourceFile): Site[] {
  const shadowed = declaresUndefined(sf);
  const specs: Record<string, MemberSpec> = {};
  for (const n of FAMILY) specs[n] = make(n, shadowed);
  return analyseUtilFamily(sf, specs);
}

export function runOnText(path: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseUtilIsTypeof, path, text);
  return { text: r.text, edits: r.edits };
}
