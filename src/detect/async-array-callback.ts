import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Confidence } from '../core/confidence.js';

const SYNC_ARRAY_METHODS = new Set(['some', 'every', 'find', 'findIndex', 'filter', 'forEach']);

export interface AsyncArrayCallbackFinding {
  line: number;
  col: number;
  method: string;
  confidence: Confidence;
  reason: string;
}

function isAsyncCallbackNode(node: Node): boolean {
  if (Node.isArrowFunction(node) || Node.isFunctionExpression(node)) {
    return node.isAsync();
  }
  return false;
}

function isKnownArrayReceiver(expr: Node): boolean {
  if (Node.isArrayLiteralExpression(expr)) return true;
  if (Node.isCallExpression(expr)) {
    const callee = expr.getExpression();
    if (Node.isPropertyAccessExpression(callee)) {
      const base = callee.getExpression();
      if (Node.isIdentifier(base) && base.getText() === 'Array' && callee.getName() === 'from') {
        return true;
      }
    }
  }
  return false;
}

/**
 * Detect async callbacks passed to synchronous Array methods (`some`, `every`, `find`, `findIndex`, `filter`, `forEach`).
 * Adapted from OpenRewrite `AsyncCallbackInSyncArrayMethod`. Read-only; never mutates code.
 */
export function findAsyncCallbacksInSyncArrayMethods(sf: SourceFile): AsyncArrayCallbackFinding[] {
  const findings: AsyncArrayCallbackFinding[] = [];

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) continue;

    const method = callee.getName();
    if (!SYNC_ARRAY_METHODS.has(method)) continue;

    const args = call.getArguments();
    if (args.length === 0) continue;
    if (!isAsyncCallbackNode(args[0]!)) continue;

    const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
    const knownArray = isKnownArrayReceiver(callee.getExpression());
    findings.push({
      line,
      col: column,
      method,
      confidence: knownArray ? 'REVIEW' : 'UNPROVEN',
      reason: knownArray ? 'async-callback-in-sync-array-method' : 'async-callback-receiver-unproven',
    });
  }

  return findings;
}
