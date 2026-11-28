import { Node, SyntaxKind, type SourceFile } from 'ts-morph';

/**
 * Small pure helpers shared by the T35 recipes (no file system, no clock: test/sandbox.test.ts scans this file too).
 */

/** The text of an identifier-like declaration name, or null. */
function bindingNames(name: Node, out: string[]): void {
  if (Node.isIdentifier(name)) { out.push(name.getText()); return; }
  if (Node.isObjectBindingPattern(name) || Node.isArrayBindingPattern(name)) {
    for (const el of name.getElements()) if (Node.isBindingElement(el)) bindingNames(el.getNameNode(), out);
  }
}

/**
 * How many declarations of the value name `name` this file contains anywhere (variable, parameter, function, class, enum, import binding,
 * catch variable, binding element). Used to prove that a name is declared exactly once, so it cannot be shadowed at any use.
 * Scope-blind on purpose: one extra declaration anywhere makes the answer 2 and the recipe degrades to REVIEW.
 */
export function declarationCount(sf: SourceFile, name: string): number {
  const found: string[] = [];
  sf.forEachDescendant((n) => {
    if (Node.isVariableDeclaration(n) || Node.isParameterDeclaration(n)) bindingNames(n.getNameNode(), found);
    else if (Node.isFunctionDeclaration(n) || Node.isFunctionExpression(n) || Node.isClassDeclaration(n) || Node.isClassExpression(n) || Node.isEnumDeclaration(n)) {
      const nm = n.getName();
      if (nm) found.push(nm);
    } else if (Node.isImportClause(n)) {
      const d = n.getDefaultImport();
      if (d) found.push(d.getText());
    } else if (Node.isNamespaceImport(n)) found.push(n.getName());
    else if (Node.isImportSpecifier(n)) found.push(n.getAliasNode()?.getText() ?? n.getName());
    else if (Node.isImportEqualsDeclaration(n)) found.push(n.getName());
    else if (Node.isCatchClause(n)) {
      const v = n.getVariableDeclaration();
      if (v) bindingNames(v.getNameNode(), found);
    } else if (Node.isModuleDeclaration(n)) found.push(n.getName());
  });
  return found.filter((x) => x === name).length;
}

/** True when the file uses ES module syntax (import/export declarations, import.meta, top-level await is not checked). */
export function hasEsmSyntax(sf: SourceFile): boolean {
  for (const st of sf.getStatements()) {
    if (Node.isImportDeclaration(st) || Node.isExportDeclaration(st)) return true;
    if (Node.isExportAssignment(st) && !st.isExportEquals()) return true;
    if (Node.isModifierable(st) && st.hasModifier(SyntaxKind.ExportKeyword)) return true;
  }
  return sf.getDescendantsOfKind(SyntaxKind.MetaProperty).some((m) => m.getKeywordToken() === SyntaxKind.ImportKeyword);
}

/** Unwrap parentheses outward: the node that actually consumes the value of `n`. */
export function outerParent(n: Node): Node | undefined {
  let cur: Node = n;
  let p = cur.getParent();
  while (p && Node.isParenthesizedExpression(p)) { cur = p; p = cur.getParent(); }
  return p;
}

/** Parse "x.y.z" into numbers; null when it is not an exact semver-looking string. */
export function parseVersion(v: string | null | undefined): [number, number, number] | null {
  if (!v) return null;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Offsets of the whole line(s) of a statement when only whitespace shares them, so removing it leaves no blank line behind. */
export function removalRange(text: string, start: number, end: number): { start: number; end: number } {
  let s = start;
  while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s--;
  if (s > 0 && text[s - 1] !== '\n') s = start;
  let e = end;
  let t = e;
  while (t < text.length && (text[t] === ' ' || text[t] === '\t')) t++;
  if (text[t] === '\r' && text[t + 1] === '\n') e = t + 2;
  else if (text[t] === '\n') e = t + 1;
  else if (t >= text.length) e = t;
  else { s = start; e = end; }
  return { start: s, end: e };
}

const COMMA_GAP = /^\s*,\s*$/;

/**
 * Edits that delete the items in `remove` from a comma separated list (import specifiers or object binding elements) and leave every kept item,
 * its spacing and its trailing comma exactly as written. A run of removed items is deleted together with the comma that joins it to a kept
 * neighbour. Returns null when a comment or anything but a comma separates the items involved (nothing is guessed: the caller keeps the list).
 * At least one item must be kept; the caller handles "remove everything".
 */
export function listRemovalEdits(text: string, items: Node[], remove: Set<Node>): Array<{ start: number; end: number; text: string }> | null {
  const edits: Array<{ start: number; end: number; text: string }> = [];
  let i = 0;
  while (i < items.length) {
    if (!remove.has(items[i]!)) { i++; continue; }
    let j = i;
    while (j + 1 < items.length && remove.has(items[j + 1]!)) j++;
    const gapOk = (a: number, b: number): boolean => COMMA_GAP.test(text.slice(items[a]!.getEnd(), items[b]!.getStart()));
    for (let k = i; k < j; k++) if (!gapOk(k, k + 1)) return null;
    if (j + 1 < items.length) {
      if (!gapOk(j, j + 1)) return null;
      edits.push({ start: items[i]!.getStart(), end: items[j + 1]!.getStart(), text: '' });
    } else if (i > 0) {
      if (!gapOk(i - 1, i)) return null;
      edits.push({ start: items[i - 1]!.getEnd(), end: items[j]!.getEnd(), text: '' });
    } else return null;
    i = j + 1;
  }
  return edits;
}
