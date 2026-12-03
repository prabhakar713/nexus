import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

function toOptionalChainText(trueExpr: Node, identName: string): string | null {
  if (Node.isPropertyAccessExpression(trueExpr)) {
    const base = trueExpr.getExpression();
    if (Node.isIdentifier(base) && base.getText() === identName) {
      return `${identName}?.${trueExpr.getName()}`;
    }
  }
  if (Node.isCallExpression(trueExpr)) {
    const callee = trueExpr.getExpression();
    if (Node.isPropertyAccessExpression(callee)) {
      const base = callee.getExpression();
      if (Node.isIdentifier(base) && base.getText() === identName) {
        const args = trueExpr.getArguments().map((a) => a.getText()).join(', ');
        return `${identName}?.${callee.getName()}(${args})`;
      }
    }
  }
  if (Node.isElementAccessExpression(trueExpr)) {
    const base = trueExpr.getExpression();
    const arg = trueExpr.getArgumentExpression();
    if (Node.isIdentifier(base) && base.getText() === identName && arg) {
      return `${identName}?.[${arg.getText()}]`;
    }
  }
  return null;
}

export function analysePreferOptionalChain(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const cond of sf.getDescendantsOfKind(SyntaxKind.ConditionalExpression)) {
    const test = cond.getCondition();
    if (!Node.isIdentifier(test)) continue;
    const whenFalse = cond.getWhenFalse();
    if (!Node.isIdentifier(whenFalse) || whenFalse.getText() !== 'undefined') continue;

    const replacement = toOptionalChainText(cond.getWhenTrue(), test.getText());
    if (!replacement) continue;

    sites.push({
      confidence: 'SAFE',
      reason: 'ternary-undefined-to-optional-chain',
      startLine: sf.getLineAndColumnAtPos(cond.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(cond.getEnd()).line,
      edits: [{ start: cond.getStart(), end: cond.getEnd(), text: replacement }],
    });
  }

  return sites;
}

export const preferOptionalChainRecipe = defineRecipe(
  {
    id: 'nexus.prefer-optional-chain',
    description:
      'Convert ternary undefined checks (`foo ? foo.bar : undefined`) to optional chaining (`foo?.bar`) (adapted from OpenRewrite PreferOptionalChain).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analysePreferOptionalChain,
);
