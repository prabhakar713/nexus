import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Confidence } from '../core/confidence.js';

const TEST_RUNNER_NAMES = new Set(['describe', 'it', 'test', 'suite', 'context']);
const FOCUSED_GLOBAL_NAMES = new Set(['fdescribe', 'fit']);

export interface FocusedTestFinding {
  line: number;
  col: number;
  kind: string;
  confidence: Confidence;
  reason: 'focused-test-only';
}

/**
 * Pure AST detector for focused tests (`.only`, `fdescribe`, `fit`) that would silently skip
 * other tests during Node 24 migration validation. Adapted from OpenRewrite rewrite-testing-frameworks.
 */
export function findFocusedTests(sf: SourceFile): FocusedTestFinding[] {
  const findings: FocusedTestFinding[] = [];

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'only') {
      const base = callee.getExpression();
      if (Node.isIdentifier(base) && TEST_RUNNER_NAMES.has(base.getText())) {
        const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
        findings.push({
          line,
          col: column,
          kind: `${base.getText()}.only`,
          confidence: 'REVIEW',
          reason: 'focused-test-only',
        });
      }
    } else if (Node.isIdentifier(callee) && FOCUSED_GLOBAL_NAMES.has(callee.getText())) {
      const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
      findings.push({
        line,
        col: column,
        kind: callee.getText(),
        confidence: 'REVIEW',
        reason: 'focused-test-only',
      });
    }
  }

  return findings;
}
