import { type Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { SiteBuilder } from '../core/edit.js';
import { isPropertyName, norm } from './bind.js';
import { listRemovalEdits, removalRange } from './t35-common.js';

/**
 * T35 fix (found by the case file nexus.util-is-typeof, "ESM named import: import specifiers are removed when all uses were rewritten").
 * addImportCleanup (bind.ts) removes the unused specifiers of ONE imported name per call, so a recipe that rewrites two names from the same
 * declaration (`import { isString, isSymbol } from 'node:util'`) produced two removal edits that overlap (applyEdits threw "edit ranges overlap")
 * and could never remove the whole declaration. This version takes every imported name of a recipe at once, computes the union of removable
 * specifiers per declaration, and emits non-overlapping edits: the whole declaration when every specifier goes, otherwise each run of removed
 * specifiers with the comma that joins it to a kept one (a comment or anything but a comma between them leaves the import as written).
 * A declaration that also has a default or namespace import is left in place (as before).
 */
export interface CleanupEntry { modules: string[]; imported: string; rewritten: Set<Node>; locals: Set<string> }

export function addImportCleanupAll(sf: SourceFile, b: SiteBuilder, entries: CleanupEntry[]): void {
  const active = entries.filter((e) => e.locals.size > 0);
  if (active.length === 0) return;
  const text = sf.getFullText();
  for (const imp of sf.getImportDeclarations()) {
    const mod = norm(imp.getModuleSpecifierValue());
    if (imp.isTypeOnly()) continue;
    const mine = active.filter((e) => e.modules.includes(mod));
    if (mine.length === 0) continue;
    const named = imp.getNamedImports();
    const removable = new Set<Node>();
    for (const spec of named) {
      const local = spec.getAliasNode()?.getText() ?? spec.getName();
      const entry = mine.find((e) => e.imported === spec.getName() && e.locals.has(local));
      if (!entry) continue;
      const stillUsed = sf.getDescendantsOfKind(SyntaxKind.Identifier).some((i) => {
        if (i.getText() !== local || entry.rewritten.has(i) || i.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) || isPropertyName(i)) return false;
        return true;
      });
      if (!stillUsed) removable.add(spec);
    }
    if (removable.size === 0) continue;
    if (removable.size === named.length) {
      if (imp.getDefaultImport() || imp.getNamespaceImport()) continue;
      const r = removalRange(text, imp.getStart(), imp.getEnd());
      b.safe('remove-unused-import', [{ start: r.start, end: r.end, text: '' }], { cleanup: true });
      continue;
    }
    const edits = listRemovalEdits(text, named, removable);
    if (edits && edits.length > 0) b.safe('remove-unused-import-specifier', edits, { cleanup: true });
  }
}
