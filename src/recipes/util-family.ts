import { Node, SyntaxKind, type CallExpression, type Identifier, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site, type TextEdit } from '../core/edit.js';
import { addUnproven, isAssignmentTarget, isPropertyName, moduleRefOf, norm, resolveIdentifier } from './bind.js';
import { addImportCleanupAll } from './t35-import-cleanup.js';

/** What a member rewrite decided: edits (SAFE) or a REVIEW reason (reported, left unchanged). */
export type Rewrite = { review: string } | { reason: string; edits: TextEdit[] };

export interface MemberSpec {
  /**
   * `callee` is the `util.isX` property access or the named-import identifier. `call` is set only when `callee` is the callee of that call.
   * `text` is the file text. The rewrite must not touch anything outside the call (or the callee when `call` is undefined).
   */
  rewrite(callee: Node, call: CallExpression | undefined, via: 'namespace' | 'named', text: string): Rewrite;
  /** When true, a named import used as a value (not called) is REVIEW. Always true today; kept explicit for readers. */
  callOnlyWhenNamed?: true;
}

/**
 * Shared binding logic for recipes that replace members of `node:util` (util.isBuffer, util.isString ...).
 * It mirrors nexus.util-is-array: SAFE only for a namespace/default/require binding or a call of a named import that really comes from node:util.
 * Destructured requires, util['x'], assignment targets, direct require('util').x calls and named imports used as values are REVIEW.
 * `guard` returns a REVIEW reason for the whole file (for example a shadowed global the rewrite would use).
 */
export function analyseUtilFamily(sf: SourceFile, specs: Record<string, MemberSpec>, guard?: (sf: SourceFile) => string | null): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const text = sf.getFullText();
  const names = Object.keys(specs);
  const fileGuard = guard ? guard(sf) : null;
  const per = new Map<string, { rewritten: Set<Node>; locals: Set<string> }>();
  for (const n of names) per.set(n, { rewritten: new Set(), locals: new Set() });

  // local name -> imported name, for `import { isString as s } from 'util'`
  const namedLocals = new Map<string, string>();
  for (const imp of sf.getImportDeclarations()) {
    if (norm(imp.getModuleSpecifierValue()) !== 'util') continue;
    for (const spec of imp.getNamedImports()) if (names.includes(spec.getName())) namedLocals.set(spec.getAliasNode()?.getText() ?? spec.getName(), spec.getName());
  }

  const apply = (r: Rewrite, how: string, node: Node): boolean => {
    if ('review' in r) { b.left('REVIEW', r.review, node); return false; }
    b.safe(r.reason || how, r.edits);
    return true;
  };

  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n) && names.includes(n.getName())) {
      const obj = n.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'util' || ref.imported !== null) return;
      if (!Node.isIdentifier(obj)) { b.left('REVIEW', 'direct-require-call', n); return; }
      if (isAssignmentTarget(n)) { b.left('REVIEW', 'assignment-target', n); return; }
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
      if (fileGuard) { b.left('REVIEW', fileGuard, n); return; }
      const p = n.getParent();
      const call = Node.isCallExpression(p) && p.getExpression() === n ? p : undefined;
      apply(specs[n.getName()]!.rewrite(n, call, 'namespace', text), 'namespace-binding', n);
      return;
    }
    if (Node.isElementAccessExpression(n)) {
      const key = n.getArgumentExpression();
      if (key && (Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key)) && names.includes(key.getLiteralValue())) {
        const ref = moduleRefOf(n.getExpression());
        if (ref && ref.module === 'util' && ref.imported === null) b.left('REVIEW', 'element-access', n);
      }
      return;
    }
    if (Node.isBindingElement(n)) {
      const name = n.getNameNode();
      if (!Node.isIdentifier(name)) return;
      const r = resolveIdentifier(name);
      if (r.kind === 'module' && r.ref.module === 'util' && r.ref.imported !== null && names.includes(r.ref.imported)) b.left('REVIEW', 'destructured-require', n);
      return;
    }
    if (Node.isIdentifier(n) && namedLocals.has(n.getText())) {
      if (n.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) || isPropertyName(n)) return;
      const p = n.getParent();
      if (Node.isExportSpecifier(p) || Node.isBindingElement(p)) return;
      const imported = namedLocals.get(n.getText())!;
      const r = resolveIdentifier(n as Identifier);
      if (r.kind !== 'module' || r.ref.module !== 'util' || r.ref.imported !== imported || r.ref.how !== 'import-specifier') return;
      if (fileGuard) { b.left('REVIEW', fileGuard, n); return; }
      if (Node.isCallExpression(p) && p.getExpression() === n) {
        if (apply(specs[imported]!.rewrite(n, p, 'named', text), 'named-import-call', n)) {
          per.get(imported)!.rewritten.add(n);
          per.get(imported)!.locals.add(n.getText());
        }
      } else {
        b.left('REVIEW', 'named-import-used-as-value', n);
      }
    }
  });

  // T35: all members at once, so two removed specifiers of one declaration never overlap (see t35-import-cleanup.ts)
  addImportCleanupAll(sf, b, names.map((name) => ({ modules: ['util'], imported: name, rewritten: per.get(name)!.rewritten, locals: per.get(name)!.locals })));
  addUnproven(sf, b, 'util', names);
  return b.sites;
}
