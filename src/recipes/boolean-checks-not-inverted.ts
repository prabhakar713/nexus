import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

const FLIPPED_EQUALITY: Partial<Record<SyntaxKind, string>> = {
  [SyntaxKind.EqualsEqualsEqualsToken]: '!==',
  [SyntaxKind.ExclamationEqualsEqualsToken]: '===',
  [SyntaxKind.EqualsEqualsToken]: '!=',
  [SyntaxKind.ExclamationEqualsToken]: '==',
};

export function analyseBooleanChecksNotInverted(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const prefix of sf.getDescendantsOfKind(SyntaxKind.PrefixUnaryExpression)) {
    if (prefix.getOperatorToken() !== SyntaxKind.ExclamationToken) continue;
    const operand = prefix.getOperand();
    if (!Node.isParenthesizedExpression(operand)) continue;
    const inner = operand.getExpression();
    if (!Node.isBinaryExpression(inner)) continue;

    const opKind = inner.getOperatorToken().getKind();
    const flipped = FLIPPED_EQUALITY[opKind];
    if (!flipped) continue;

    sites.push({
      confidence: 'SAFE',
      reason: 'boolean-check-not-inverted',
      startLine: sf.getLineAndColumnAtPos(prefix.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(prefix.getEnd()).line,
      edits: [
        {
          start: prefix.getStart(),
          end: prefix.getEnd(),
          text: `${inner.getLeft().getText()} ${flipped} ${inner.getRight().getText()}`,
        },
      ],
    });
  }

  return sites;
}

export const booleanChecksNotInvertedRecipe = defineRecipe(
  {
    id: 'nexus.boolean-checks-not-inverted',
    description:
      'Simplify inverted equality checks like `!(a === b)` to `a !== b` (adapted from OpenRewrite BooleanChecksNotInverted).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseBooleanChecksNotInverted,
);
