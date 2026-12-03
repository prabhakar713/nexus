import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { declarationsOf } from '../core/binding.js';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

export function analyseAddParseIntRadix(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'parseInt') continue;

    const args = call.getArguments();
    if (args.length !== 1) continue;
    const arg0 = args[0]!;
    if (Node.isSpreadElement(arg0)) continue;

    const startLine = sf.getLineAndColumnAtPos(call.getStart()).line;
    const endLine = sf.getLineAndColumnAtPos(call.getEnd()).line;
    const decls = declarationsOf(callee);
    if (decls.length > 0) {
      sites.push({
        confidence: 'REVIEW',
        reason: 'shadowed-parseInt',
        startLine,
        endLine,
        edits: [],
      });
      continue;
    }

    const pos = arg0.getEnd();
    sites.push({
      confidence: 'SAFE',
      reason: 'global-parseInt-missing-radix',
      startLine,
      endLine,
      edits: [{ start: pos, end: pos, text: ', 10' }],
    });
  }

  return sites;
}

export const addParseIntRadixRecipe = defineRecipe(
  {
    id: 'nexus.add-parse-int-radix',
    description:
      'Add explicit base-10 radix to 1-argument global parseInt(x) calls -> parseInt(x, 10) (adapted from OpenRewrite AddParseIntRadix). Binding-aware: leaves shadowed local parseInt and member calls untouched.',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseAddParseIntRadix,
);
