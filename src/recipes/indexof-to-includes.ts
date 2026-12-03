import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

function isKnownLiteralReceiver(expr: Node): boolean {
  return (
    Node.isStringLiteral(expr) ||
    Node.isNoSubstitutionTemplateLiteral(expr) ||
    Node.isArrayLiteralExpression(expr)
  );
}

function isNegativeOne(node: Node): boolean {
  return (
    Node.isPrefixUnaryExpression(node) &&
    node.getOperatorToken() === SyntaxKind.MinusToken &&
    Node.isNumericLiteral(node.getOperand()) &&
    node.getOperand().getText() === '1'
  );
}

function isZero(node: Node): boolean {
  return Node.isNumericLiteral(node) && node.getText() === '0';
}

export function analyseIndexOfToIncludes(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const bin of sf.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    const op = bin.getOperatorToken().getKind();
    const left = bin.getLeft();
    const right = bin.getRight();

    if (!Node.isCallExpression(left)) continue;
    const callee = left.getExpression();
    if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'indexOf') continue;

    const args = left.getArguments();
    if (args.length !== 1) continue;
    const arg0 = args[0]!;
    if (Node.isSpreadElement(arg0)) continue;

    let negated: boolean | null = null;
    if ((op === SyntaxKind.ExclamationEqualsEqualsToken || op === SyntaxKind.ExclamationEqualsToken) && isNegativeOne(right)) {
      negated = false;
    } else if (op === SyntaxKind.GreaterThanEqualsToken && isZero(right)) {
      negated = false;
    } else if ((op === SyntaxKind.EqualsEqualsEqualsToken || op === SyntaxKind.EqualsEqualsToken) && isNegativeOne(right)) {
      negated = true;
    } else if (op === SyntaxKind.LessThanToken && isZero(right)) {
      negated = true;
    }
    if (negated === null) continue;

    const receiver = callee.getExpression();
    const startLine = sf.getLineAndColumnAtPos(bin.getStart()).line;
    const endLine = sf.getLineAndColumnAtPos(bin.getEnd()).line;

    if (!isKnownLiteralReceiver(receiver)) {
      sites.push({
        confidence: 'REVIEW',
        reason: 'unproven-indexof-receiver',
        startLine,
        endLine,
        edits: [],
      });
      continue;
    }

    const prefix = negated ? '!' : '';
    const replacement = `${prefix}${receiver.getText()}.includes(${arg0.getText()})`;
    sites.push({
      confidence: 'SAFE',
      reason: 'indexof-to-includes',
      startLine,
      endLine,
      edits: [{ start: bin.getStart(), end: bin.getEnd(), text: replacement }],
    });
  }

  return sites;
}

export const indexOfToIncludesRecipe = defineRecipe(
  {
    id: 'nexus.indexof-to-includes',
    description:
      'Replace `.indexOf(x) !== -1` / `>= 0` with `.includes(x)` and `=== -1` / `< 0` with `!.includes(x)` (adapted from OpenRewrite IndexOfReplaceableByContains). SAFE on literal string/array receivers; REVIEW otherwise.',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseIndexOfToIncludes,
);
