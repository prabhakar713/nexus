import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { declarationsOf } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';

const CONSOLE_LOG_METHODS = new Set(['log', 'error', 'warn', 'debug', 'info']);

export interface ConsoleLoggingFinding {
  line: number;
  col: number;
  method: string;
  confidence: Confidence;
  reason: 'console-logging-in-source';
}

/**
 * Pure AST detector for unshadowed `console.*` logging calls in source code.
 * Adapted from OpenRewrite rewrite-logging-frameworks (`SystemOutToLogging` / `SystemErrToLogging`).
 */
export function findConsoleLoggingCalls(sf: SourceFile): ConsoleLoggingFinding[] {
  const findings: ConsoleLoggingFinding[] = [];

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) continue;

    const method = callee.getName();
    if (!CONSOLE_LOG_METHODS.has(method)) continue;

    const base = callee.getExpression();
    if (!Node.isIdentifier(base) || base.getText() !== 'console') continue;
    if (declarationsOf(base).length > 0) continue;

    const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
    findings.push({
      line,
      col: column,
      method,
      confidence: 'REVIEW',
      reason: 'console-logging-in-source',
    });
  }

  return findings;
}
