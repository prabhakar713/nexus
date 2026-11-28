import { Node, SyntaxKind, type Identifier, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { addImportCleanup, addUnproven, declaresOwnGlobal, isPropertyName, moduleRefOf, norm, resolveIdentifier } from './bind.js';

/**
 * util._extend(target, { one: prop }) -> Object.assign(target, { one: prop }).
 * Official replacement is Object.assign (DEP0060, runtime deprecation in Node 22).
 * SAFE (catalogue entry util-extend-v2): a call with exactly two arguments whose second argument is an object literal with EXACTLY ONE
 * plain property (a name or string or number key with a value, or a shorthand; no spread, computed key, getter, setter, method or __proto__),
 * through a namespace, default, require or named import bound to node:util.
 * Why only one property: Node's _extend copies keys in REVERSE order (executed on Node 24: keys [x,y,z] come out as [z,y,x], Object.assign gives [x,y,z]),
 * so with two or more properties the key order of the target can change and JSON.stringify output changes. With one property the two are identical.
 * The deprecations page does not state that a non-object source is equivalent either, so every other call shape is REVIEW and left for manual review (NX-R007).
 * REVIEW also: a file that declares its own `Object` (the replacement would name something else), a destructured require, a direct require('util')._extend, a use as a value. UNPROVEN: an undeclared `util`, computed access, spread.
 */
/** True when the literal has exactly one property and it is a plain one: no spread, computed key, accessor, method or __proto__. */
function isSinglePlainProperty(lit: Node): boolean {
  if (!Node.isObjectLiteralExpression(lit)) return false;
  const props = lit.getProperties();
  if (props.length !== 1) return false;
  const p = props[0]!;
  if (Node.isShorthandPropertyAssignment(p)) return p.getName() !== '__proto__' && !p.getObjectAssignmentInitializer();
  if (!Node.isPropertyAssignment(p)) return false;
  const name = p.getNameNode();
  if (Node.isIdentifier(name)) return name.getText() !== '__proto__';
  if (Node.isStringLiteral(name)) return name.getLiteralText() !== '__proto__';
  return Node.isNumericLiteral(name);
}

export function analyseUtilExtend(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const rewritten = new Set<Node>();
  const locals = new Set<string>();
  // HC-03: the rewrite writes the global `Object`; a file that declares its own `Object` gets REVIEW instead of an edit.
  let ownObject: boolean | undefined;
  const objectShadowed = (): boolean => (ownObject ??= declaresOwnGlobal(sf, 'Object'));

  const namedLocals = new Set<string>();
  for (const imp of sf.getImportDeclarations()) {
    if (norm(imp.getModuleSpecifierValue()) !== 'util') continue;
    for (const spec of imp.getNamedImports()) if (spec.getName() === '_extend') namedLocals.add(spec.getAliasNode()?.getText() ?? spec.getName());
  }

  const classify = (callee: Node, call: Node | undefined, isNamed: boolean): void => {
    if (call && Node.isCallExpression(call) && call.getExpression() === callee) {
      const args = call.getArguments();
      if (args.length === 2 && Node.isObjectLiteralExpression(args[1]) && isSinglePlainProperty(args[1]) && objectShadowed()) {
        b.left('REVIEW', 'file-declares-own-object', call);
      } else if (args.length === 2 && Node.isObjectLiteralExpression(args[1]) && isSinglePlainProperty(args[1])) {
        b.safe(isNamed ? 'named-import-call' : 'namespace-binding', [{ start: callee.getStart(), end: callee.getEnd(), text: 'Object.assign' }]);
        if (isNamed && Node.isIdentifier(callee)) { rewritten.add(callee); locals.add(callee.getText()); }
      } else {
        b.left('REVIEW', 'unsupported-arguments', call);
      }
    } else {
      b.left('REVIEW', 'used-as-value', callee);
    }
  };

  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n) && n.getName() === '_extend') {
      const obj = n.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'util' || ref.imported !== null) return;
      if (!Node.isIdentifier(obj)) { b.left('REVIEW', 'direct-require-call', n); return; }
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
      classify(n, n.getParent(), false);
      return;
    }
    if (Node.isBindingElement(n)) {
      const name = n.getNameNode();
      if (!Node.isIdentifier(name)) return;
      const r = resolveIdentifier(name);
      if (r.kind === 'module' && r.ref.module === 'util' && r.ref.imported === '_extend') b.left('REVIEW', 'destructured-require', n);
      return;
    }
    if (Node.isIdentifier(n) && namedLocals.has(n.getText())) {
      if (n.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) || isPropertyName(n)) return;
      const p = n.getParent();
      if (Node.isExportSpecifier(p) || Node.isBindingElement(p)) return;
      const r = resolveIdentifier(n as Identifier);
      if (r.kind !== 'module' || r.ref.module !== 'util' || r.ref.imported !== '_extend' || r.ref.how !== 'import-specifier') return;
      classify(n, p, true);
    }
  });

  addImportCleanup(sf, b, { modules: ['util'], imported: '_extend', rewritten, locals });
  addUnproven(sf, b, 'util', ['_extend']);
  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseUtilExtend, file, text);
  return { text: r.text, edits: r.edits };
}
