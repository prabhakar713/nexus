import { Node, type CallExpression, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { defineRecipe, type Recipe } from '../core/recipe.js';
import { addUnproven, isAssignmentTarget, moduleRefOf } from './bind.js';

/**
 * DEP0059 (NX-R008): `util.log(msg)` -> `console.log(new Date().toISOString(), msg)`.
 * SAFE when bound to `node:util` (namespace/default/named `log` call) with non-spread arguments.
 */
export function analyseUtilLog(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n) && n.getName() === 'log') {
      const ref = moduleRefOf(n.getExpression());
      if (!ref || ref.module !== 'util' || ref.imported !== null) return;
      if (isAssignmentTarget(n)) { b.left('REVIEW', 'assignment-target', n); return; }
      const parent = n.getParent();
      if (!Node.isCallExpression(parent) || parent.getExpression() !== n) {
        b.left('REVIEW', 'value-reference', n);
        return;
      }
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', parent); return; }
      editCall(parent, b);
      return;
    }
    if (Node.isCallExpression(n) && Node.isIdentifier(n.getExpression())) {
      const id = n.getExpression();
      const ref = moduleRefOf(id);
      if (!ref || ref.module !== 'util' || ref.imported !== 'log') return;
      if (ref.confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', n); return; }
      editCall(n, b);
    }
  });
  addUnproven(sf, b, 'util', ['log']);
  return b.sites;
}

function editCall(call: CallExpression, b: SiteBuilder): void {
  const args = call.getArguments();
  if (args.some((a) => Node.isSpreadElement(a))) {
    b.left('REVIEW', 'spread-arguments', call);
    return;
  }
  const callee = call.getExpression();
  const argText = args.map((a) => a.getText()).join(', ');
  const replacement = argText.length > 0
    ? `console.log(new Date().toISOString(), ${argText})`
    : 'console.log(new Date().toISOString())';
  b.safe('util-log-to-console-log', [{ start: callee.getStart(), end: call.getEnd(), text: replacement }]);
}

export const utilLogToConsoleLogRecipe: Recipe = defineRecipe(
  {
    id: 'nexus.util-log-to-console-log',
    description: 'Rewrite DEP0059 util.log(...) to console.log(new Date().toISOString(), ...).',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseUtilLog,
);
