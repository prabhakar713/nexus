import { Node, SyntaxKind, type Expression, type IfStatement, type SourceFile, type Statement } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

const ASSIGNMENT_OPERATORS = new Set<SyntaxKind>([
  SyntaxKind.EqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.SlashEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

function hasPotentialSideEffects(expr: Expression): boolean {
  if (
    expr.getDescendantsOfKind(SyntaxKind.CallExpression).length > 0 ||
    expr.getDescendantsOfKind(SyntaxKind.NewExpression).length > 0 ||
    expr.getDescendantsOfKind(SyntaxKind.AwaitExpression).length > 0 ||
    expr.getDescendantsOfKind(SyntaxKind.YieldExpression).length > 0 ||
    expr.getDescendantsOfKind(SyntaxKind.DeleteExpression).length > 0
  ) {
    return true;
  }

  for (const pre of expr.getDescendantsOfKind(SyntaxKind.PrefixUnaryExpression)) {
    const op = pre.getOperatorToken();
    if (op === SyntaxKind.PlusPlusToken || op === SyntaxKind.MinusMinusToken) return true;
  }
  for (const post of expr.getDescendantsOfKind(SyntaxKind.PostfixUnaryExpression)) {
    const op = post.getOperatorToken();
    if (op === SyntaxKind.PlusPlusToken || op === SyntaxKind.MinusMinusToken) return true;
  }
  for (const bin of expr.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (ASSIGNMENT_OPERATORS.has(bin.getOperatorToken().getKind())) return true;
  }
  if (Node.isCallExpression(expr) || Node.isNewExpression(expr) || Node.isAwaitExpression(expr)) {
    return true;
  }
  if (Node.isBinaryExpression(expr) && ASSIGNMENT_OPERATORS.has(expr.getOperatorToken().getKind())) {
    return true;
  }
  return false;
}

function branchStatements(stmt: Statement): Statement[] {
  if (Node.isBlock(stmt)) {
    return stmt.getStatements().filter((s) => !Node.isEmptyStatement(s));
  }
  return Node.isEmptyStatement(stmt) ? [] : [stmt];
}

function canonicalBranchKey(stmts: Statement[]): string {
  return stmts.map((s) => s.getText().replace(/\s+/g, ' ').trim()).join('\n');
}

function hasLexicalDeclaration(stmts: Statement[]): boolean {
  return stmts.some(
    (s) =>
      Node.isVariableStatement(s) ||
      Node.isFunctionDeclaration(s) ||
      Node.isClassDeclaration(s),
  );
}

function lineIndentAt(fullText: string, pos: number): string {
  const lineStart = fullText.lastIndexOf('\n', pos - 1) + 1;
  let end = lineStart;
  while (end < fullText.length && (fullText[end] === ' ' || fullText[end] === '\t')) {
    end++;
  }
  return fullText.slice(lineStart, end);
}

function dedentStatementText(text: string, targetIndent: string): string {
  return text
    .split('\n')
    .map((line, idx) => {
      if (idx === 0) return line;
      if (line.startsWith(targetIndent + '  ')) {
        return targetIndent + line.slice(targetIndent.length + 2);
      }
      if (line.startsWith(targetIndent + '\t')) {
        return targetIndent + line.slice(targetIndent.length + 1);
      }
      return line;
    })
    .join('\n');
}

export function analyseAllBranchesIdentical(sf: SourceFile): Site[] {
  const sites: Site[] = [];
  const fullText = sf.getFullText();

  for (const ifStmt of sf.getDescendantsOfKind(SyntaxKind.IfStatement)) {
    const parent = ifStmt.getParent();
    if (Node.isIfStatement(parent) && parent.getElseStatement() === ifStmt) {
      continue;
    }

    const conditions: Expression[] = [];
    const branches: Statement[] = [];
    let cur: IfStatement | undefined = ifStmt;
    let hasFinalElse = false;

    while (cur) {
      conditions.push(cur.getExpression());
      branches.push(cur.getThenStatement());
      const el = cur.getElseStatement();
      if (!el) break;
      if (Node.isIfStatement(el)) {
        cur = el;
      } else {
        branches.push(el);
        hasFinalElse = true;
        break;
      }
    }

    if (!hasFinalElse || branches.length < 2) continue;

    const firstStmts = branchStatements(branches[0]!);
    if (firstStmts.length === 0) continue;

    const firstKey = canonicalBranchKey(firstStmts);
    const allMatch = branches.every((b) => canonicalBranchKey(branchStatements(b)) === firstKey);
    if (!allMatch) continue;

    const startLine = sf.getLineAndColumnAtPos(ifStmt.getStart()).line;
    const endLine = sf.getLineAndColumnAtPos(ifStmt.getEnd()).line;

    if (conditions.some((c) => hasPotentialSideEffects(c))) {
      sites.push({
        confidence: 'REVIEW',
        reason: 'all-branches-identical-side-effect-condition',
        startLine,
        endLine,
        edits: [],
      });
      continue;
    }

    const indent = lineIndentAt(fullText, ifStmt.getStart());
    const replacement = hasLexicalDeclaration(firstStmts) && Node.isBlock(branches[0]!)
      ? branches[0]!.getText()
      : firstStmts.map((s) => dedentStatementText(s.getText(), indent)).join(`\n${indent}`);

    sites.push({
      confidence: 'SAFE',
      reason: 'all-branches-identical',
      startLine,
      endLine,
      edits: [
        {
          start: ifStmt.getStart(),
          end: ifStmt.getEnd(),
          text: replacement,
        },
      ],
    });
  }

  return sites;
}

export const allBranchesIdenticalRecipe = defineRecipe(
  {
    id: 'nexus.all-branches-identical',
    description:
      'Collapse `if / else` chains where every branch has an identical body (adapted from moderneinc/recipes-go AllBranchesIdentical).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseAllBranchesIdentical,
);
