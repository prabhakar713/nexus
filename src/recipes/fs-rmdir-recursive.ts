import { Node, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { defineRecipe, type Recipe } from '../core/recipe.js';
import { addUnproven, isAssignmentTarget, moduleRefOf } from './bind.js';

const METHODS: Record<string, string> = {
  rmdir: 'rm',
  rmdirSync: 'rmSync',
};

/**
 * DEP0147 (NX-R014): `fs.rmdir(path, { recursive: true }, ...)` -> `fs.rm(path, { recursive: true }, ...)`
 * and `fs.rmdirSync(path, { recursive: true })` -> `fs.rmSync(path, { recursive: true })`.
 * Plain `fs.rmdir(path)` without `{ recursive: true }` is untouched.
 */
export function analyseFsRmdirRecursive(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n)) {
      const targetName = METHODS[n.getName()];
      if (!targetName) return;
      const obj = n.getExpression();
      let ref = moduleRefOf(obj);
      // Support fs.promises.rmdir(...)
      if (!ref && Node.isPropertyAccessExpression(obj) && obj.getName() === 'promises') {
        const fsRef = moduleRefOf(obj.getExpression());
        if (fsRef && fsRef.module === 'fs' && fsRef.imported === null) {
          ref = { ...fsRef, module: 'fs/promises' };
        }
      }
      if (!ref || (ref.module !== 'fs' && ref.module !== 'fs/promises') || ref.imported !== null) return;
      if (isAssignmentTarget(n)) { b.left('REVIEW', 'assignment-target', n); return; }
      const parent = n.getParent();
      if (!Node.isCallExpression(parent) || parent.getExpression() !== n) return;
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', parent); return; }
      checkAndEdit(parent, n.getNameNode(), targetName, b);
      return;
    }
    if (Node.isCallExpression(n) && Node.isIdentifier(n.getExpression())) {
      const id = n.getExpression();
      const ref = moduleRefOf(id);
      if (!ref || (ref.module !== 'fs' && ref.module !== 'fs/promises') || !ref.imported) return;
      const targetName = METHODS[ref.imported];
      if (!targetName) return;
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
      b.left('REVIEW', 'named-import-or-destructure', n);
    }
  });
  addUnproven(sf, b, 'fs', ['rmdir', 'rmdirSync']);
  return b.sites;
}

function checkAndEdit(call: CallExpression, nameNode: Node, targetName: string, b: SiteBuilder): void {
  const args = call.getArguments();
  if (args.length < 2) return; // Plain rmdir(path) is not deprecated
  const opts = args[1]!;
  if (!Node.isObjectLiteralExpression(opts)) {
    // rmdir(path, cb) has a callback as 2nd arg (no options); skip arrow/function expressions
    if (Node.isArrowFunction(opts) || Node.isFunctionExpression(opts)) return;
    b.left('REVIEW', 'non-literal-options', call);
    return;
  }
  const recProp = opts.getProperty('recursive');
  if (!recProp) return;
  if (!Node.isPropertyAssignment(recProp)) {
    b.left('REVIEW', 'non-literal-recursive-option', call);
    return;
  }
  const init = recProp.getInitializer();
  if (!init) return;
  if (init.getKind() === SyntaxKind.FalseKeyword) return;
  if (init.getKind() !== SyntaxKind.TrueKeyword) {
    b.left('REVIEW', 'dynamic-recursive-option', call);
    return;
  }
  b.safe('fs-rmdir-recursive', [{ start: nameNode.getStart(), end: nameNode.getEnd(), text: targetName }]);
}

export const fsRmdirRecursiveRecipe: Recipe = defineRecipe(
  {
    id: 'nexus.fs-rmdir-recursive',
    description: 'Rewrite DEP0147 fs.rmdir(..., { recursive: true }) to fs.rm(..., { recursive: true }).',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseFsRmdirRecursive,
);
