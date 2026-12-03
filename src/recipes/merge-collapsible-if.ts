import { Node, SyntaxKind, type Expression, type IfStatement, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

function needsParensForAnd(expr: Expression): boolean {
  if (Node.isParenthesizedExpression(expr)) return false;
  if (Node.isConditionalExpression(expr)) return true;
  if (Node.isBinaryExpression(expr)) {
    const op = expr.getOperatorToken().getKind();
    // Lower precedence than `&&` (14): `||` (13), `??` (13), assignments, comma
    return (
      op === SyntaxKind.BarBarToken ||
      op === SyntaxKind.QuestionQuestionToken ||
      op === SyntaxKind.CommaToken ||
      op === SyntaxKind.EqualsToken ||
      op === SyntaxKind.PlusEqualsToken ||
      op === SyntaxKind.MinusEqualsToken ||
      op === SyntaxKind.AmpersandAmpersandEqualsToken ||
      op === SyntaxKind.BarBarEqualsToken ||
      op === SyntaxKind.QuestionQuestionEqualsToken
    );
  }
  return false;
}

function formatCondForAnd(expr: Expression): string {
  const text = expr.getText();
  return needsParensForAnd(expr) ? `(${text})` : text;
}

function isCollapsibleOuter(ifStmt: IfStatement): IfStatement | undefined {
  if (ifStmt.getElseStatement()) return undefined;
  const thenStmt = ifStmt.getThenStatement();
  if (!Node.isBlock(thenStmt)) return undefined;
  const realStmts = thenStmt.getStatements().filter((s) => !Node.isEmptyStatement(s));
  if (realStmts.length !== 1) return undefined;
  const only = realStmts[0]!;
  if (!Node.isIfStatement(only)) return undefined;
  if (only.getElseStatement()) return undefined;
  return only;
}

function dedentBlockText(blockText: string, targetIndent: string): string {
  return blockText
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

function lineIndentAt(fullText: string, pos: number): string {
  const lineStart = fullText.lastIndexOf('\n', pos - 1) + 1;
  let end = lineStart;
  while (end < fullText.length && (fullText[end] === ' ' || fullText[end] === '\t')) {
    end++;
  }
  return fullText.slice(lineStart, end);
}

export function analyseMergeCollapsibleIf(sf: SourceFile): Site[] {
  const sites: Site[] = [];
  const fullText = sf.getFullText();

  for (const ifStmt of sf.getDescendantsOfKind(SyntaxKind.IfStatement)) {
    // Avoid overlapping edits if an enclosing `if` is also collapsible
    const parentBlock = ifStmt.getParent();
    const grandParent = parentBlock?.getParent();
    if (Node.isBlock(parentBlock) && Node.isIfStatement(grandParent) && isCollapsibleOuter(grandParent) === ifStmt) {
      continue;
    }

    const innerIf = isCollapsibleOuter(ifStmt);
    if (!innerIf) continue;

    const indent = lineIndentAt(fullText, ifStmt.getStart());
    const combinedCond = `${formatCondForAnd(ifStmt.getExpression())} && ${formatCondForAnd(innerIf.getExpression())}`;
    const innerThenText = dedentBlockText(innerIf.getThenStatement().getText(), indent);

    sites.push({
      confidence: 'SAFE',
      reason: 'merge-collapsible-if',
      startLine: sf.getLineAndColumnAtPos(ifStmt.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(ifStmt.getEnd()).line,
      edits: [
        {
          start: ifStmt.getStart(),
          end: ifStmt.getEnd(),
          text: `if (${combinedCond}) ${innerThenText}`,
        },
      ],
    });
  }

  return sites;
}

export const mergeCollapsibleIfRecipe = defineRecipe(
  {
    id: 'nexus.merge-collapsible-if',
    description:
      'Merge nested `if` statements without `else` clauses into a single `if` with `&&` (adapted from moderneinc/recipes-go MergeCollapsibleIf).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseMergeCollapsibleIf,
);
