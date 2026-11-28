import { Node, SyntaxKind, type SourceFile, type Identifier } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { addImportCleanup, addUnproven, declaresOwnGlobal, isAssignmentTarget, isPropertyName, moduleRefOf, norm, resolveIdentifier } from './bind.js';

/**
 * util.isArray(x) -> Array.isArray(x).
 * SAFE: `util.isArray` where util is bound to node:util by import or require (default, namespace, require, const alias), and a call of a named import `isArray`.
 * REVIEW (reported, not rewritten): destructured require, element access util['isArray'], a named import used as a value, an assignment target, a direct require('util').isArray.
 * REVIEW also: a file that declares its own `Array` (parameter, variable, function, class, import, catch variable), because `Array.isArray` would then name something else.
 * UNPROVEN (reported, not rewritten): an undeclared `util`, computed access, spread.
 */
export function analyseUtilIsArray(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const rewritten = new Set<Node>();
  const locals = new Set<string>();
  // HC-03: the rewrite writes the global `Array`; a file that declares its own `Array` gets REVIEW instead of an edit.
  let ownArray: boolean | undefined;
  const arrayShadowed = (): boolean => (ownArray ??= declaresOwnGlobal(sf, 'Array'));

  const namedLocals = new Set<string>();
  for (const imp of sf.getImportDeclarations()) {
    if (norm(imp.getModuleSpecifierValue()) !== 'util') continue;
    for (const spec of imp.getNamedImports()) if (spec.getName() === 'isArray') namedLocals.add(spec.getAliasNode()?.getText() ?? spec.getName());
  }

  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n) && n.getName() === 'isArray') {
      const obj = n.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'util' || ref.imported !== null) return;
      if (!Node.isIdentifier(obj)) { b.left('REVIEW', 'direct-require-call', n); return; }
      if (isAssignmentTarget(n)) { b.left('REVIEW', 'assignment-target', n); return; }
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
      if (arrayShadowed()) { b.left('REVIEW', 'file-declares-own-array', n); return; }
      b.safe('namespace-binding', [{ start: n.getStart(), end: n.getEnd(), text: 'Array.isArray' }]);
      return;
    }
    if (Node.isElementAccessExpression(n)) {
      const key = n.getArgumentExpression();
      if (key && (Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key)) && key.getLiteralValue() === 'isArray') {
        const ref = moduleRefOf(n.getExpression());
        if (ref && ref.module === 'util' && ref.imported === null) b.left('REVIEW', 'element-access', n);
      }
      return;
    }
    if (Node.isBindingElement(n)) {
      const name = n.getNameNode();
      if (!Node.isIdentifier(name)) return;
      const r = resolveIdentifier(name);
      if (r.kind === 'module' && r.ref.module === 'util' && r.ref.imported === 'isArray') b.left('REVIEW', 'destructured-require', n);
      return;
    }
    if (Node.isIdentifier(n) && namedLocals.has(n.getText())) {
      if (n.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) || isPropertyName(n)) return;
      const p = n.getParent();
      if (Node.isExportSpecifier(p) || Node.isBindingElement(p)) return;
      const r = resolveIdentifier(n as Identifier);
      if (r.kind !== 'module' || r.ref.module !== 'util' || r.ref.imported !== 'isArray' || r.ref.how !== 'import-specifier') return;
      if (Node.isCallExpression(p) && p.getExpression() === n && arrayShadowed()) {
        b.left('REVIEW', 'file-declares-own-array', n);
      } else if (Node.isCallExpression(p) && p.getExpression() === n) {
        b.safe('named-import-call', [{ start: n.getStart(), end: n.getEnd(), text: 'Array.isArray' }]);
        rewritten.add(n);
        locals.add(n.getText());
      } else {
        b.left('REVIEW', 'named-import-used-as-value', n);
      }
    }
  });

  addImportCleanup(sf, b, { modules: ['util'], imported: 'isArray', rewritten, locals });
  addUnproven(sf, b, 'util', ['isArray']);
  return b.sites;
}

export function runOnText(path: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseUtilIsArray, path, text);
  return { text: r.text, edits: r.edits };
}
