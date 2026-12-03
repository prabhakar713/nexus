import { Node, SyntaxKind, type Expression, type SourceFile, type Statement } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

const BOOLEAN_PRODUCING_BINARY_OPS = new Set<SyntaxKind>([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.LessThanToken,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.InstanceOfKeyword,
  SyntaxKind.InKeyword,
]);

function isGuaranteedBoolean(expr: Expression): boolean {
  if (Node.isParenthesizedExpression(expr)) {
    return isGuaranteedBoolean(expr.getExpression());
  }
  if (expr.getKind() === SyntaxKind.TrueKeyword || expr.getKind() === SyntaxKind.FalseKeyword) return true;
  if (Node.isPrefixUnaryExpression(expr) && expr.getOperatorToken() === SyntaxKind.ExclamationToken) {
    return true;
  }
  if (Node.isBinaryExpression(expr)) {
    const op = expr.getOperatorToken().getKind();
    if (BOOLEAN_PRODUCING_BINARY_OPS.has(op)) return true;
    if (op === SyntaxKind.AmpersandAmpersandToken || op === SyntaxKind.BarBarToken) {
      return isGuaranteedBoolean(expr.getLeft()) && isGuaranteedBoolean(expr.getRight());
    }
  }
  return false;
}

function extractSingleReturnBool(stmt: Statement): boolean | undefined {
  let target: Statement = stmt;
  if (Node.isBlock(stmt)) {
    const real = stmt.getStatements().filter((s) => !Node.isEmptyStatement(s));
    if (real.length !== 1) return undefined;
    target = real[0]!;
  }
  if (!Node.isReturnStatement(target)) return undefined;
  const expr = target.getExpression();
  if (!expr) return undefined;
  if (expr.getKind() === SyntaxKind.TrueKeyword) return true;
  if (expr.getKind() === SyntaxKind.FalseKeyword) return false;
  return undefined;
}

function formatReturnExpr(cond: Expression, positive: boolean): string {
  if (positive) {
    return isGuaranteedBoolean(cond) ? cond.getText() : `Boolean(${cond.getText()})`;
  }
  if (Node.isPrefixUnaryExpression(cond) && cond.getOperatorToken() === SyntaxKind.ExclamationToken) {
    const inner = cond.getOperand();
    return isGuaranteedBoolean(inner) ? inner.getText() : `Boolean(${inner.getText()})`;
  }
  if (
    Node.isIdentifier(cond) ||
    Node.isPropertyAccessExpression(cond) ||
    Node.isElementAccessExpression(cond) ||
    Node.isCallExpression(cond) ||
    Node.isParenthesizedExpression(cond)
  ) {
    return `!${cond.getText()}`;
  }
  return `!(${cond.getText()})`;
}

function collectContainerStatements(sf: SourceFile): Statement[][] {
  const lists: Statement[][] = [sf.getStatements()];
  for (const block of sf.getDescendantsOfKind(SyntaxKind.Block)) {
    lists.push(block.getStatements());
  }
  return lists;
}

export function analyseSimplifyIfReturnBool(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const stmts of collectContainerStatements(sf)) {
    const realStmts = stmts.filter((s) => !Node.isEmptyStatement(s));
    for (let i = 0; i < realStmts.length; i++) {
      const stmt = realStmts[i]!;
      if (!Node.isIfStatement(stmt)) continue;

      const thenBool = extractSingleReturnBool(stmt.getThenStatement());
      if (thenBool === undefined) continue;

      const elseStmt = stmt.getElseStatement();
      if (elseStmt) {
        if (Node.isIfStatement(elseStmt)) continue;
        const elseBool = extractSingleReturnBool(elseStmt);
        if (elseBool === undefined || elseBool === thenBool) continue;

        const exprText = formatReturnExpr(stmt.getExpression(), thenBool);
        sites.push({
          confidence: 'SAFE',
          reason: 'simplify-if-return-bool',
          startLine: sf.getLineAndColumnAtPos(stmt.getStart()).line,
          endLine: sf.getLineAndColumnAtPos(stmt.getEnd()).line,
          edits: [
            {
              start: stmt.getStart(),
              end: stmt.getEnd(),
              text: `return ${exprText};`,
            },
          ],
        });
        continue;
      }

      const nextStmt = realStmts[i + 1];
      if (!nextStmt) continue;
      const nextBool = extractSingleReturnBool(nextStmt);
      if (nextBool === undefined || nextBool === thenBool) continue;

      const exprText = formatReturnExpr(stmt.getExpression(), thenBool);
      sites.push({
        confidence: 'SAFE',
        reason: 'simplify-if-return-bool',
        startLine: sf.getLineAndColumnAtPos(stmt.getStart()).line,
        endLine: sf.getLineAndColumnAtPos(nextStmt.getEnd()).line,
        edits: [
          {
            start: stmt.getStart(),
            end: nextStmt.getEnd(),
            text: `return ${exprText};`,
          },
        ],
      });
    }
  }

  return sites;
}

export const simplifyIfReturnBoolRecipe = defineRecipe(
  {
    id: 'nexus.simplify-if-return-bool',
    description:
      'Simplify `if (cond) { return true; } else { return false; }` (or sequential `return false;`) to a single `return` expression (adapted from moderneinc/recipes-go SimplifyIfReturnBool).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseSimplifyIfReturnBool,
);
