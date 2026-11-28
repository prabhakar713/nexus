import { Node, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { moduleRefOf } from './bind.js';

function isGlobalProcess(expr: Node): boolean {
  if (!Node.isIdentifier(expr) || expr.getText() !== 'process') return false;
  return expr.getDefinitions().length === 0;
}

function findAssertIdentifier(sf: SourceFile): string | null {
  for (const imp of sf.getImportDeclarations()) {
    const mod = imp.getModuleSpecifierValue().replace(/^node:/, '');
    if (mod !== 'assert') continue;
    const def = imp.getDefaultImport();
    if (def) return def.getText();
    const ns = imp.getNamespaceImport();
    if (ns) return ns.getText();
  }
  for (const v of sf.getVariableDeclarations()) {
    const init = v.getInitializer();
    if (!init) continue;
    const ref = moduleRefOf(init);
    if (ref && ref.module === 'assert' && ref.imported === null && Node.isIdentifier(v.getNameNode())) {
      return v.getNameNode().getText();
    }
  }
  return null;
}

/**
 * Node.js DEP0100: process.assert() was removed in Node 23.
 * Rewrites `process.assert(cond, msg?)` -> `<assertId>.ok(cond, msg?)` when an
 * `assert` / `node:assert` binding is already in scope; otherwise flags REVIEW.
 */
export function analyseProcessAssert(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const assertId = findAssertIdentifier(sf);

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'assert') return;
    const obj = callee.getExpression();
    if (!isGlobalProcess(obj)) return;

    if (!assertId) {
      b.left('REVIEW', 'process-assert-no-binding: process.assert() was removed in Node 23; import node:assert and call assert.ok(...).', n);
      return;
    }

    b.safe('process-assert-to-node-assert', [
      { start: callee.getStart(), end: callee.getEnd(), text: `${assertId}.ok` },
    ]);
  });

  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseProcessAssert, file, text);
  return { text: r.text, edits: r.edits };
}
