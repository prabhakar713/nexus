import { Node, SyntaxKind, type Identifier, type SourceFile } from 'ts-morph';
import { findUnproven, norm, resolveExpression, resolveIdentifier, type ModuleRef } from '../core/binding.js';
import type { SiteBuilder, TextEdit } from '../core/edit.js';

export { norm, resolveExpression, resolveIdentifier, type ModuleRef };

/** The module reference behind an expression, or null when it is local, global or unresolved. */
export function moduleRefOf(expr: Node): ModuleRef | null {
  const r = resolveExpression(expr);
  return r.kind === 'module' ? r.ref : null;
}

/** Report, as UNPROVEN, places where this recipe's module cannot be resolved (undeclared name, computed access, spread). Never edits. */
export function addUnproven(sf: SourceFile, b: SiteBuilder, module: string, members: string[]): void {
  for (const u of findUnproven(sf, { dynamicLoads: false, candidate: (m, mem) => m === module && (mem === '*' || members.includes(mem)) })) {
    b.left('UNPROVEN', u.reason, u.node);
  }
}

/** True when the identifier is the property name of `x.name`, not a use of a binding called name. */
export function isPropertyName(id: Identifier): boolean {
  const p = id.getParent();
  return Node.isPropertyAccessExpression(p) && p.getNameNode() === id;
}

/** True when the node is the target of an assignment (=, +=, ++ ...). Rewriting it would change what is assigned to. */
export function isAssignmentTarget(n: Node): boolean {
  const p = n.getParent();
  if (Node.isBinaryExpression(p)) {
    const k = p.getOperatorToken().getKind();
    return p.getLeft() === n && k >= SyntaxKind.FirstAssignment && k <= SyntaxKind.LastAssignment;
  }
  if (Node.isPrefixUnaryExpression(p) || Node.isPostfixUnaryExpression(p)) {
    const k = p.getOperatorToken();
    return k === SyntaxKind.PlusPlusToken || k === SyntaxKind.MinusMinusToken;
  }
  return false;
}

/** Offsets of the whole line(s) of a statement when only whitespace shares them, so removing it leaves no blank line behind. */
function wholeLineRange(text: string, start: number, end: number): { start: number; end: number } {
  let s = start;
  while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s--;
  if (s > 0 && text[s - 1] !== '\n') s = start; // something else on the line before the statement
  let e = end;
  let t = e;
  while (t < text.length && (text[t] === ' ' || text[t] === '\t')) t++;
  if (text[t] === '\r' && text[t + 1] === '\n') e = t + 2;
  else if (text[t] === '\n') e = t + 1;
  else if (t >= text.length) e = t;
  else { s = start; e = end; } // code follows on the same line: remove only the statement
  return { start: s, end: e };
}

/**
 * After a recipe rewrote every use of a named import, remove the specifier (or the whole declaration) when nothing else uses it.
 * Conservative: when several specifiers must go but not all, or a default or namespace import shares the declaration, the import is left in place.
 */
export function addImportCleanup(sf: SourceFile, b: SiteBuilder, opts: { modules: string[]; imported: string; rewritten: Set<Node>; locals: Set<string> }): void {
  if (opts.locals.size === 0) return;
  const text = sf.getFullText();
  for (const imp of sf.getImportDeclarations()) {
    if (!opts.modules.includes(norm(imp.getModuleSpecifierValue())) || imp.isTypeOnly()) continue;
    const named = imp.getNamedImports();
    const removable = named.filter((spec) => {
      const local = spec.getAliasNode()?.getText() ?? spec.getName();
      if (spec.getName() !== opts.imported || !opts.locals.has(local)) return false;
      return !sf.getDescendantsOfKind(SyntaxKind.Identifier).some((i) => {
        if (i.getText() !== local || opts.rewritten.has(i) || i.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) || isPropertyName(i)) return false;
        return true;
      });
    });
    if (removable.length === 0) continue;
    if (removable.length === named.length && !imp.getDefaultImport() && !imp.getNamespaceImport()) {
      const r = wholeLineRange(text, imp.getStart(), imp.getEnd());
      b.safe('remove-unused-import', [{ start: r.start, end: r.end, text: '' }], { cleanup: true });
    } else if (removable.length === 1 && named.length > 1) {
      const i = named.indexOf(removable[0]);
      const edit: TextEdit = i < named.length - 1
        ? { start: named[i].getStart(), end: named[i + 1].getStart(), text: '' }
        : { start: named[i - 1].getEnd(), end: named[i].getEnd(), text: '' };
      b.safe('remove-unused-import-specifier', [edit], { cleanup: true });
    }
  }
}

/** True when the file declares its own `Buffer` (function, class, parameter, variable or import from another module), so the global is shadowed. */
export function declaresOwnBuffer(sf: SourceFile): boolean {
  for (const fn of sf.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) {
    if (fn.getName() === 'Buffer') return true;
  }
  for (const cls of sf.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
    if (cls.getName() === 'Buffer') return true;
  }
  for (const p of sf.getDescendantsOfKind(SyntaxKind.Parameter)) {
    const name = p.getNameNode();
    if (Node.isIdentifier(name) && name.getText() === 'Buffer') return true;
  }
  for (const d of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    if (!Node.isIdentifier(d.getNameNode()) || d.getName() !== 'Buffer') continue;
    const init = d.getInitializer();
    const ref = init ? moduleRefOf(init) : null;
    if (ref && ref.module === 'buffer') continue;
    return true;
  }
  for (const imp of sf.getImportDeclarations()) {
    if (norm(imp.getModuleSpecifierValue()) === 'buffer') continue;
    if (imp.getDefaultImport()?.getText() === 'Buffer') return true;
    if (imp.getNamespaceImport()?.getText() === 'Buffer') return true;
    for (const spec of imp.getNamedImports()) {
      const local = spec.getAliasNode()?.getText() ?? spec.getName();
      if (local === 'Buffer') return true;
    }
  }
  return false;
}

/**
 * True when the file declares its own binding called `name` anywhere (parameter, variable, destructured name, function, class, enum, namespace,
 * import of any module, catch variable), so a recipe that writes the global `name` (Array.isArray, Object.assign) would mean something else.
 * It is file-wide and deliberately conservative: the result is REVIEW for the whole file, never a wrong SAFE edit (audit HC-03, DECISIONS D-P3-43).
 */
export function declaresOwnGlobal(sf: SourceFile, name: string): boolean {
  for (const k of [SyntaxKind.FunctionDeclaration, SyntaxKind.FunctionExpression, SyntaxKind.ClassDeclaration, SyntaxKind.ClassExpression, SyntaxKind.EnumDeclaration, SyntaxKind.ModuleDeclaration] as const) {
    for (const d of sf.getDescendantsOfKind(k)) {
      const n = (d as unknown as { getName?: () => string | undefined }).getName?.();
      if (n === name) return true;
    }
  }
  const names = (nameNode: Node): boolean => {
    if (Node.isIdentifier(nameNode)) return nameNode.getText() === name;
    return nameNode.getDescendantsOfKind(SyntaxKind.BindingElement).some((e) => { const x = e.getNameNode(); return Node.isIdentifier(x) && x.getText() === name; });
  };
  for (const p of sf.getDescendantsOfKind(SyntaxKind.Parameter)) if (names(p.getNameNode())) return true;
  for (const d of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) if (names(d.getNameNode())) return true;
  for (const c of sf.getDescendantsOfKind(SyntaxKind.CatchClause)) { const v = c.getVariableDeclaration(); if (v && names(v.getNameNode())) return true; }
  for (const imp of sf.getImportDeclarations()) {
    if (imp.getDefaultImport()?.getText() === name || imp.getNamespaceImport()?.getText() === name) return true;
    for (const spec of imp.getNamedImports()) if ((spec.getAliasNode()?.getText() ?? spec.getName()) === name) return true;
  }
  for (const ie of sf.getDescendantsOfKind(SyntaxKind.ImportEqualsDeclaration)) if (ie.getName() === name) return true;
  return false;
}
