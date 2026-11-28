import { Node, SyntaxKind, type BindingElement, type Identifier, type ImportDeclaration, type ImportSpecifier, type SourceFile, type VariableStatement } from 'ts-morph';
import { SiteBuilder, type Site, type TextEdit } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { addUnproven, isAssignmentTarget, isPropertyName, moduleRefOf, norm, resolveExpression, resolveIdentifier } from './bind.js';
import { declarationCount, listRemovalEdits, removalRange } from './t35-common.js';

const MODES = ['F_OK', 'R_OK', 'W_OK', 'X_OK'];

/**
 * fs.F_OK -> fs.constants.F_OK for a namespace, default import, require or a direct require('fs') of node:fs.
 * DEP0176: the removed getters are obtained from fs.constants, which is the same constant.
 * SAFE: the property access on a binding proven to be node:fs. The edit only inserts `.constants`.
 *
 * T35 EXTEND (catalogue entry 42): a NAMED IMPORT or a DESTRUCTURED REQUIRE of F_OK / R_OK / W_OK / X_OK is rewritten by qualifying each use with a namespace binding of
 * node:fs that the file already has (`import fs, { R_OK } from 'fs'` -> `fs.constants.R_OK`), and the specifier / destructured element is then removed.
 * It is SAFE only when ALL of these are proven in the one file; otherwise the specifier stays REVIEW (reported, byte-identical):
 *   - a namespace/default import (or a top-level `const x = require('fs')` placed BEFORE the destructuring) of node:fs exists, and its name is declared exactly once in the file
 *     (so it cannot be shadowed at any use); there is no ensureImport: when the file has no such binding nothing is added;
 *   - the specifier is not type-only, and the destructuring has no default value, rest element, computed key or nested pattern for the element;
 *   - every occurrence of the local name in the file is a plain read that resolves to that specifier: no shorthand property `{ R_OK }`, no `export { R_OK }`,
 *     no assignment, no type query, no second declaration of the same name.
 * REVIEW (reported, not rewritten): an assignment target, a require that is not Node's.
 * UNPROVEN (reported, not rewritten): an undeclared `fs`, computed access, spread.
 */
export function analyseFsAccessConstants(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n) && MODES.includes(n.getName())) {
      const obj = n.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'fs' || ref.imported !== null) return;
      if (isAssignmentTarget(n)) { b.left('REVIEW', 'assignment-target', n); return; }
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
      b.safe('namespace-binding', [{ start: obj.getEnd(), end: obj.getEnd(), text: '.constants' }]);
    }
  });
  namedForms(sf, b);
  addUnproven(sf, b, 'fs', MODES);
  return b.sites;
}

interface Item { node: ImportSpecifier | BindingElement; imported: string; local: string; nameNode: Identifier }

/** Candidate namespace bindings of node:fs, in source order: default/namespace imports, `import x = require('fs')`, top-level `const x = require('fs')`. */
function namespaceBindings(sf: SourceFile): Array<{ name: string; end: number }> {
  const out: Array<{ name: string; end: number }> = [];
  for (const st of sf.getStatements()) {
    if (Node.isImportDeclaration(st)) {
      if (norm(st.getModuleSpecifierValue()) !== 'fs' || st.isTypeOnly()) continue;
      const d = st.getDefaultImport();
      const ns = st.getNamespaceImport();
      if (d) out.push({ name: d.getText(), end: 0 }); // an import is hoisted: usable everywhere
      if (ns) out.push({ name: ns.getText(), end: 0 });
    } else if (Node.isImportEqualsDeclaration(st)) {
      const ref = resolveExpression(st.getNameNode());
      if (ref.kind === 'module' && ref.ref.module === 'fs' && ref.ref.imported === null && !st.isTypeOnly()) out.push({ name: st.getName(), end: st.getEnd() });
    } else if (Node.isVariableStatement(st) && st.getDeclarationKind() === 'const') {
      for (const d of st.getDeclarations()) {
        const nm = d.getNameNode();
        const init = d.getInitializer();
        if (!Node.isIdentifier(nm) || !init) continue;
        const r = resolveExpression(init);
        if (r.kind === 'module' && r.ref.module === 'fs' && r.ref.imported === null && r.ref.confidence === 'SAFE') out.push({ name: nm.getText(), end: d.getEnd() });
      }
    }
  }
  return out;
}

/**
 * The qualifying edits for every use of `item.local`, or null when any occurrence of that name is not a plain read of this specifier.
 * Nothing is rewritten for the specifier when null (all or nothing), so a half-rewritten name can never remain.
 */
function referenceEdits(sf: SourceFile, item: Item, ns: string): TextEdit[] | null {
  const edits: TextEdit[] = [];
  const replacement = `${ns}.constants.${item.imported}`;
  for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (id.getText() !== item.local || id === item.nameNode) continue;
    const p = id.getParent();
    if (!p) return null;
    if (Node.isImportSpecifier(p) && p.getAliasNode() !== undefined && p.getNameNode() === id) continue; // the imported name of `{ R_OK as r }` is not a binding
    if (Node.isBindingElement(p) && p.getPropertyNameNode() === id) continue; // the key of `{ R_OK: r } = ...`
    if (id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)) return null; // another import declares the same local name
    if (isPropertyName(id)) continue; // x.R_OK
    if (Node.isPropertyAssignment(p) && p.getNameNode() === id) continue; // { R_OK: 1 }
    if (Node.isShorthandPropertyAssignment(p) || Node.isExportSpecifier(p)) return null;
    if (id.getFirstAncestorByKind(SyntaxKind.TypeQuery) || isAssignmentTarget(id)) return null;
    const r = resolveIdentifier(id);
    const okHow = r.kind === 'module' && (r.ref.how === 'import-specifier' || r.ref.how === 'destructured');
    if (r.kind !== 'module' || !okHow || r.ref.module !== 'fs' || r.ref.imported !== item.imported || r.ref.confidence !== 'SAFE') return null;
    edits.push({ start: id.getStart(), end: id.getEnd(), text: replacement });
  }
  return edits;
}

/** The first usable namespace binding that is initialised before `before` (a destructuring) and before every use (a require const), with the qualifying edits. */
function qualify(sf: SourceFile, item: Item, bindings: Array<{ name: string; end: number }>, before: number): TextEdit[] | null {
  for (const c of bindings) {
    if (before > 0 && c.end > before) continue;
    const edits = referenceEdits(sf, item, c.name);
    if (edits && edits.every((e) => e.start >= c.end)) return edits;
    if (!edits) return null; // an occurrence is not a plain read: no namespace helps
  }
  return null;
}

/** The statement `const { ... } = ...;` a destructuring declaration belongs to, only when it is a direct declaration of that statement (not a for-loop head). */
function statementOf(vd: Node): VariableStatement | null {
  const list = vd.getParent();
  const st = list ? list.getParent() : undefined;
  return st && Node.isVariableStatement(st) ? st : null;
}

function namedForms(sf: SourceFile, b: SiteBuilder): void {
  const text = sf.getFullText();
  if (!MODES.some((m) => text.includes(m))) return;
  const bindings = namespaceBindings(sf).filter((c) => declarationCount(sf, c.name) === 1);

  // ---- named imports
  for (const imp of sf.getImportDeclarations()) {
    if (norm(imp.getModuleSpecifierValue()) !== 'fs') continue;
    const named = imp.getNamedImports();
    const items: Item[] = named.filter((s) => MODES.includes(s.getName())).map((s) => ({ node: s, imported: s.getName(), local: s.getAliasNode()?.getText() ?? s.getName(), nameNode: (s.getAliasNode() ?? s.getNameNode()) as Identifier }));
    if (items.length === 0) continue;
    const done = new Set<Node>();
    for (const it of items) {
      const spec = it.node as ImportSpecifier;
      const edits = imp.isTypeOnly() || spec.isTypeOnly() ? null : qualify(sf, it, bindings, 0);
      if (!edits || edits.length === 0) { b.left('REVIEW', 'named-import', it.node); continue; }
      for (const e of edits) b.safe('named-import-qualified', [e]);
      done.add(it.node);
    }
    if (done.size > 0) removeFromImport(b, text, imp, named, done);
  }

  // ---- destructured requires
  for (const vd of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const pattern = vd.getNameNode();
    if (!Node.isObjectBindingPattern(pattern)) continue;
    const init = vd.getInitializer();
    if (!init) continue;
    const base = resolveExpression(init);
    if (base.kind !== 'module' || base.ref.module !== 'fs' || base.ref.imported !== null) continue;
    const elements = pattern.getElements();
    const items: Item[] = [];
    for (const el of elements) {
      const nm = el.getNameNode();
      if (el.getDotDotDotToken() || !Node.isIdentifier(nm)) continue;
      const key = el.getPropertyNameNode();
      const imported = key ? (Node.isIdentifier(key) ? key.getText() : '') : nm.getText();
      if (MODES.includes(imported)) items.push({ node: el, imported, local: nm.getText(), nameNode: nm });
    }
    if (items.length === 0) continue;
    const hasRest = elements.some((el) => el.getDotDotDotToken());
    const stmt = statementOf(vd);
    const exported = !!stmt && stmt.isExported();
    const usable = base.ref.confidence === 'SAFE' && !hasRest && !exported;
    const done = new Set<Node>();
    for (const it of items) {
      const el = it.node as BindingElement;
      const edits = usable && !el.getInitializer() ? qualify(sf, it, bindings, vd.getStart()) : null;
      if (!edits || edits.length === 0) { b.left('REVIEW', 'destructured-require', it.node); continue; }
      for (const e of edits) b.safe('destructured-qualified', [e]);
      done.add(it.node);
    }
    if (done.size > 0) removeFromPattern(b, text, vd, elements, done);
  }
}

function removeFromImport(b: SiteBuilder, text: string, imp: ImportDeclaration, named: ImportSpecifier[], done: Set<Node>): void {
  const def = imp.getDefaultImport();
  if (done.size === named.length) {
    if (!def) {
      const r = removalRange(text, imp.getStart(), imp.getEnd());
      b.safe('remove-unused-import', [{ start: r.start, end: r.end, text: '' }], { cleanup: true });
      return;
    }
    const nb = imp.getImportClause()?.getNamedBindings();
    if (nb && /^\s*,\s*$/.test(text.slice(def.getEnd(), nb.getStart()))) b.safe('remove-unused-import-specifier', [{ start: def.getEnd(), end: nb.getEnd(), text: '' }], { cleanup: true });
    return;
  }
  const edits = listRemovalEdits(text, named, done);
  if (edits && edits.length > 0) b.safe('remove-unused-import-specifier', edits, { cleanup: true });
}

function removeFromPattern(b: SiteBuilder, text: string, vd: Node, elements: BindingElement[], done: Set<Node>): void {
  if (done.size === elements.length) {
    const stmt = statementOf(vd);
    if (stmt && stmt.getDeclarations().length === 1) {
      const r = removalRange(text, stmt.getStart(), stmt.getEnd());
      b.safe('remove-unused-destructuring', [{ start: r.start, end: r.end, text: '' }], { cleanup: true });
    }
    return;
  }
  const edits = listRemovalEdits(text, elements, done);
  if (edits && edits.length > 0) b.safe('remove-unused-destructuring-element', edits, { cleanup: true });
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseFsAccessConstants, file, text);
  return { text: r.text, edits: r.edits };
}
