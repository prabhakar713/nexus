import { Node, SyntaxKind, type CallExpression, type Identifier, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText, type RecipeContext } from '../core/recipe.js';
import { resolveExpression } from './bind.js';
import { declOf, isReassigned, isTsFile, isWriteTarget, unwrapExpr, usesOf } from './t34-common.js';

/** @types/node major from which Dirent.parentPath is typed (catalogue entry nexus.dirent-path). */
const TYPES_NODE_WITH_PARENT_PATH = 20;

/** Array methods whose first callback parameter is one element of the array. */
const ELEMENT_CALLBACKS = new Set(['forEach', 'map', 'filter', 'find', 'findLast', 'findIndex', 'findLastIndex', 'some', 'every', 'flatMap']);
/** Methods that return some of the same elements. The catalogue keeps these REVIEW: the result is no longer the direct readdir result. */
const KEEP_ELEMENTS = new Set(['filter', 'sort', 'slice', 'reverse', 'toSorted', 'toReversed']);
/** Methods that put a foreign element into the array, so the elements are no longer all Dirents. */
const MUTATORS = new Set(['push', 'unshift', 'splice', 'fill', 'copyWithin']);

type Kind = 'proven' | 'derived';

/**
 * T34. dirent.path -> dirent.parentPath (DEP0178: Dirent.path was removed in Node 24 and reads as undefined: no exception, wrong paths).
 * Proof of the receiver, from one file:
 *  - the array is `fs.readdirSync(p, { withFileTypes: true })` or `await fs.promises.readdir(p, { withFileTypes: true })` (fs or fs/promises proven by binding;
 *    the options argument is an object literal with exactly one `withFileTypes` property whose value is the literal `true`, and no spread);
 *    directly, or through a `const` bound to it that nothing pushes into or writes an element of;
 *  - the receiver is the loop variable of `for (const d of <that array>)` or the first parameter of a forEach/map/find/some/... callback over it,
 *    and nothing assigns to that variable.
 * SAFE: a plain read `d.path` of such a receiver, used as a value.
 * REVIEW (not rewritten): an existence probe. The access is the condition of `?:`, or it is compared with `null` or `undefined`.
 * Rewriting those changes a fallback that treats a missing `.path` as "rebuild the path yourself". The value inside the true branch may still be rewritten.
 * REVIEW (reported, not rewritten): `d.path = ...` or delete, `d['path']`, destructuring `{ path }` of a proven Dirent, a receiver reached through filter/sort/slice/reverse,
 * a receiver variable that is reassigned, and every site in a TypeScript file when the project's @types/node is older than 20 (the rewrite would not compile).
 * Not reported and never rewritten: `.path` on anything else (Express req.path), readdir without withFileTypes (strings), fs-extra, a function parameter,
 * a class field, and the callback form `fs.readdir(p, { withFileTypes: true }, cb)`.
 * Output floor 18.20.0: parentPath exists from Node 18.20.0 / 20.12.0 / 21.4.0 (fs docs history); it is absent on 16.20.2 (experiment e6).
 */
export function analyseDirentPath(sf: SourceFile, ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const typesTooOld = isTsFile(sf) && typeof ctx?.typesNode === 'number' && ctx.typesNode < TYPES_NODE_WITH_PARENT_PATH;

  const readdirKind = (call: CallExpression): 'sync' | 'async' | null => {
    const r = resolveExpression(call.getExpression());
    if (r.kind !== 'module' || r.ref.confidence !== 'SAFE') return null;
    let kind: 'sync' | 'async' | null = null;
    if (r.ref.module === 'fs' && r.ref.imported === 'readdirSync') kind = 'sync';
    else if (r.ref.module === 'fs/promises' && r.ref.imported === 'readdir') kind = 'async';
    if (!kind) return null;
    const args = call.getArguments();
    const opts = args[1] ? unwrapExpr(args[1]) : undefined;
    if (!opts || !Node.isObjectLiteralExpression(opts)) return null;
    const props = opts.getProperties();
    let found: Node | undefined;
    let count = 0;
    for (const p of props) {
      if (Node.isSpreadAssignment(p)) return null;
      if (!(Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p) || Node.isMethodDeclaration(p) || Node.isGetAccessorDeclaration(p) || Node.isSetAccessorDeclaration(p))) return null;
      const nameNode = p.getNameNode();
      if (Node.isComputedPropertyName(nameNode)) return null;
      if (nameNode.getText().replace(/^['"]|['"]$/g, '') === 'withFileTypes') { count++; found = p; }
    }
    if (count !== 1 || !found || !Node.isPropertyAssignment(found)) return null;
    const v = found.getInitializer();
    return v && unwrapExpr(v).getKind() === SyntaxKind.TrueKeyword ? kind : null;
  };

  const constArrays = new Map<Node, Kind>();
  const arrayKind = (expr: Node, depth = 0): Kind | null => {
    if (depth > 4) return null;
    const e = unwrapExpr(expr);
    if (Node.isAwaitExpression(e)) {
      const inner = unwrapExpr(e.getExpression());
      return Node.isCallExpression(inner) && readdirKind(inner) === 'async' ? 'proven' : null;
    }
    if (Node.isCallExpression(e)) {
      if (readdirKind(e) === 'sync') return 'proven';
      const callee = e.getExpression();
      if (Node.isPropertyAccessExpression(callee) && KEEP_ELEMENTS.has(callee.getName()) && arrayKind(callee.getExpression(), depth + 1) !== null) return 'derived';
      return null;
    }
    if (Node.isIdentifier(e)) {
      const d = declOf(e);
      if (!d || !Node.isVariableDeclaration(d) || !Node.isIdentifier(d.getNameNode())) return null;
      if (d.getFirstAncestorByKind(SyntaxKind.VariableStatement)?.getDeclarationKind() !== 'const') return null;
      const cached = constArrays.get(d);
      if (cached) return cached;
      const init = d.getInitializer();
      if (!init) return null;
      const k = arrayKind(init, depth + 1);
      if (k === null) return null;
      const name = d.getName();
      const mutated = usesOf(sf, d, name).some((id) => {
        const p = id.getParent();
        if (Node.isPropertyAccessExpression(p) && p.getExpression() === id) {
          const call = p.getParent();
          return MUTATORS.has(p.getName()) && Node.isCallExpression(call) && call.getExpression() === p;
        }
        if (Node.isElementAccessExpression(p) && p.getExpression() === id) return isWriteTarget(p);
        return false;
      });
      if (mutated) return null;
      constArrays.set(d, k);
      return k;
    }
    return null;
  };

  /** Receiver declarations (loop variable or callback parameter) -> how they are proven. */
  const receivers = new Map<Node, Kind>();
  const bindingPathElements: Node[] = [];
  const addReceiver = (nameNode: Node, decl: Node, kind: Kind): void => {
    if (Node.isIdentifier(nameNode)) { receivers.set(decl, kind); return; }
    if (Node.isObjectBindingPattern(nameNode)) {
      for (const el of nameNode.getElements()) {
        if (el.getDotDotDotToken() || (el.getPropertyNameNode()?.getText() ?? el.getNameNode().getText()).replace(/^['"]|['"]$/g, '') === 'path') bindingPathElements.push(el);
      }
    }
  };

  sf.forEachDescendant((n) => {
    if (Node.isForOfStatement(n)) {
      if (n.isAwaited()) return;
      const k = arrayKind(n.getExpression());
      if (k === null) return;
      const init = n.getInitializer();
      if (!Node.isVariableDeclarationList(init) || init.getDeclarations().length !== 1) return;
      const d = init.getDeclarations()[0]!;
      addReceiver(d.getNameNode(), d, k);
      return;
    }
    if (Node.isCallExpression(n)) {
      const c = n.getExpression();
      if (!Node.isPropertyAccessExpression(c) || !ELEMENT_CALLBACKS.has(c.getName())) return;
      const k = arrayKind(c.getExpression());
      if (k === null) return;
      const cb = n.getArguments()[0];
      if (!cb || !(Node.isArrowFunction(cb) || Node.isFunctionExpression(cb))) return;
      const p = cb.getParameters()[0];
      if (!p || p.getInitializer() || p.getDotDotDotToken()) return;
      addReceiver(p.getNameNode(), p, k);
    }
  });

  sf.forEachDescendant((n) => {
    // `const { path } = d` / `const { path: p } = d` with a proven Dirent receiver.
    if (Node.isBindingElement(n) && !bindingPathElements.includes(n)) {
      const pattern = n.getParent();
      const decl = pattern ? pattern.getParent() : undefined;
      if (!Node.isObjectBindingPattern(pattern) || !Node.isVariableDeclaration(decl)) return;
      const init = decl.getInitializer() ? unwrapExpr(decl.getInitializer()!) : undefined;
      if (!init || !Node.isIdentifier(init)) return;
      const d = declOf(init);
      if (!d || !receivers.has(d)) return;
      const key = (n.getPropertyNameNode()?.getText() ?? n.getNameNode().getText()).replace(/^['"]|['"]$/g, '');
      if (n.getDotDotDotToken() || key === 'path') bindingPathElements.push(n);
      return;
    }
    if (Node.isPropertyAccessExpression(n) && n.getName() === 'path') {
      const obj = unwrapExpr(n.getExpression());
      if (!Node.isIdentifier(obj)) return;
      const d = declOf(obj);
      const kind = d ? receivers.get(d) : undefined;
      if (!d || !kind) return;
      if (isWriteTarget(n) || Node.isDeleteExpression(n.getParent())) { b.left('REVIEW', 'assignment-target', n); return; }
      if (kind === 'derived') { b.left('REVIEW', 'dirent-via-chain', n); return; }
      if (isReassigned(sf, d, obj.getText())) { b.left('REVIEW', 'receiver-reassigned', n); return; }
      if (typesTooOld) { b.left('REVIEW', 'types-node-too-old', n); return; }
      if (isExistenceProbe(n)) { b.left('REVIEW', 'existence-probe', n); return; }
      const name = n.getNameNode();
      b.safe('proven-dirent', [{ start: name.getStart(), end: name.getEnd(), text: 'parentPath' }]);
      return;
    }
    if (Node.isElementAccessExpression(n)) {
      const key = n.getArgumentExpression();
      if (!key || !(Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key)) || key.getLiteralValue() !== 'path') return;
      const obj = unwrapExpr(n.getExpression());
      if (!Node.isIdentifier(obj)) return;
      const d = declOf(obj as Identifier);
      if (d && receivers.has(d)) b.left('REVIEW', 'element-access', n);
    }
  });
  for (const el of bindingPathElements) b.left('REVIEW', 'destructured-path', el);
  return b.sites;
}

/** True when `.path` is only being asked whether it exists, not being used as a path. */
function isExistenceProbe(access: Node): boolean {
  const p = access.getParent();
  if (!p) return false;
  if (Node.isConditionalExpression(p) && p.getCondition() === access) return true;
  if (Node.isBinaryExpression(p) && (p.getLeft() === access || p.getRight() === access)) {
    const op = p.getOperatorToken().getKind();
    const compared = op === SyntaxKind.EqualsEqualsEqualsToken || op === SyntaxKind.ExclamationEqualsEqualsToken || op === SyntaxKind.EqualsEqualsToken || op === SyntaxKind.ExclamationEqualsToken;
    if (!compared) return false;
    const other = unwrapExpr(p.getLeft() === access ? p.getRight() : p.getLeft());
    return other.getKind() === SyntaxKind.NullKeyword || (Node.isIdentifier(other) && other.getText() === 'undefined') || Node.isVoidExpression(other);
  }
  return false;
}

export function runOnText(file: string, text: string, ctx?: RecipeContext): { text: string; edits: number } {
  const r = rewriteText(analyseDirentPath, file, text, ctx);
  return { text: r.text, edits: r.edits };
}
