import { Node, SyntaxKind, type Block, type SourceFile, type Statement } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

function isTerminatingStatement(stmt: Statement): boolean {
  return (
    Node.isReturnStatement(stmt) ||
    Node.isThrowStatement(stmt) ||
    Node.isContinueStatement(stmt) ||
    Node.isBreakStatement(stmt)
  );
}

function getLastRealStatement(block: Block): Statement | undefined {
  const stmts = block.getStatements().filter((s) => !Node.isEmptyStatement(s));
  return stmts.at(-1);
}

function collectTopLevelBindings(stmts: Statement[]): Set<string> {
  const names = new Set<string>();
  for (const stmt of stmts) {
    if (Node.isVariableStatement(stmt)) {
      for (const decl of stmt.getDeclarations()) {
        for (const ident of decl.getNameNode().getDescendantsOfKind(SyntaxKind.Identifier)) {
          names.add(ident.getText());
        }
        if (Node.isIdentifier(decl.getNameNode())) {
          names.add(decl.getNameNode().getText());
        }
      }
    } else if (Node.isFunctionDeclaration(stmt) || Node.isClassDeclaration(stmt)) {
      const name = stmt.getName();
      if (name) names.add(name);
    }
  }
  return names;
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
  const lines = text.split('\n');
  return lines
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

export function analyseRemoveRedundantElse(sf: SourceFile): Site[] {
  const sites: Site[] = [];
  const fullText = sf.getFullText();

  for (const ifStmt of sf.getDescendantsOfKind(SyntaxKind.IfStatement)) {
    const elseStmt = ifStmt.getElseStatement();
    if (!elseStmt || Node.isIfStatement(elseStmt)) continue;

    const thenStmt = ifStmt.getThenStatement();
    if (!Node.isBlock(thenStmt)) continue;

    const lastThen = getLastRealStatement(thenStmt);
    if (!lastThen || !isTerminatingStatement(lastThen)) continue;

    const parent = ifStmt.getParent();
    const siblingStmts = Node.isBlock(parent) || Node.isSourceFile(parent) ? parent.getStatements() : [];
    const siblingBindings = collectTopLevelBindings(siblingStmts);

    const indent = lineIndentAt(fullText, ifStmt.getStart());
    let replacement: string;

    if (Node.isBlock(elseStmt)) {
      const elseStmts = elseStmt.getStatements().filter((s) => !Node.isEmptyStatement(s));
      const elseBindings = collectTopLevelBindings(elseStmts);
      let hasCollision = false;
      for (const name of elseBindings) {
        if (siblingBindings.has(name)) {
          hasCollision = true;
          break;
        }
      }
      if (hasCollision) continue;

      if (elseStmts.length === 0) {
        replacement = '';
      } else {
        const lifted = elseStmts.map((s) => dedentStatementText(s.getText(), indent)).join(`\n${indent}`);
        replacement = `\n${indent}${lifted}`;
      }
    } else {
      replacement = `\n${indent}${elseStmt.getText()}`;
    }

    sites.push({
      confidence: 'SAFE',
      reason: 'remove-redundant-else',
      startLine: sf.getLineAndColumnAtPos(ifStmt.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(elseStmt.getEnd()).line,
      edits: [
        {
          start: thenStmt.getEnd(),
          end: elseStmt.getEnd(),
          text: replacement,
        },
      ],
    });
  }

  return sites;
}

export const removeRedundantElseRecipe = defineRecipe(
  {
    id: 'nexus.remove-redundant-else',
    description:
      'Remove redundant `else` after an `if` block ending in `return`, `throw`, `continue`, or `break` (adapted from moderneinc/recipes-go RemoveRedundantElse).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseRemoveRedundantElse,
);
