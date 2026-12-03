import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { resolveExpression } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';

export interface TypeAttributionEntry {
  line: number;
  col: number;
  kind: 'CallExpression' | 'PropertyAccessExpression';
  target: string;
  resolution: 'module' | 'global' | 'local' | 'unproven';
  module?: string;
  imported?: string | null;
  confidence?: Confidence;
  inferredType: 'string' | 'number' | 'unknown';
}

export interface TypeReportOptions {
  onlyMissing?: boolean;
  typeOfExpr?: (file: string, start: number, end: number) => 'string' | 'number' | 'unknown';
}

export function buildTypeAttributionReport(sf: SourceFile, opts: TypeReportOptions = {}): TypeAttributionEntry[] {
  const filePath = sf.getFilePath();
  const entries: TypeAttributionEntry[] = [];

  const inspectNode = (node: Node, kind: TypeAttributionEntry['kind'], expr: Node, label: string) => {
    const res = resolveExpression(expr);
    const inferredType = opts.typeOfExpr ? opts.typeOfExpr(filePath, expr.getStart(), expr.getEnd()) : 'unknown';
    if (opts.onlyMissing && res.kind !== 'unproven' && inferredType !== 'unknown') {
      return;
    }
    const { line, column } = sf.getLineAndColumnAtPos(node.getStart());
    entries.push({
      line,
      col: column,
      kind,
      target: /^[A-Za-z_$][\w$.]{0,39}$/.test(label) ? label : '<expr>',
      resolution: res.kind,
      ...(res.kind === 'module'
        ? { module: res.ref.module, imported: res.ref.imported, confidence: res.ref.confidence }
        : {}),
      inferredType,
    });
  };

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    const targetExpr = Node.isPropertyAccessExpression(callee) ? callee.getExpression() : callee;
    const label = Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText().slice(0, 40);
    inspectNode(call, 'CallExpression', targetExpr, label);
  }

  for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    inspectNode(prop, 'PropertyAccessExpression', prop.getExpression(), prop.getName());
  }

  return entries.sort((a, b) => a.line - b.line || a.col - b.col);
}

export function formatTypeAttributionReport(entries: readonly TypeAttributionEntry[]): string {
  const header = 'line:col\tkind\ttarget\tresolution\ttype';
  const rows = entries.map((e) => {
    const resLabel = e.resolution === 'module' && e.module ? `module:${e.module}` : e.resolution;
    return `${e.line}:${e.col}\t${e.kind}\t${e.target}\t${resLabel}\t${e.inferredType}`;
  });
  return [header, ...rows].join('\n');
}
