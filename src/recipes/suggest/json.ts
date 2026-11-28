import { ts } from 'ts-morph';

/** Positions-only JSON reading for package.json (T37). Nothing is re-serialised: only offsets in the ORIGINAL text are returned. Pure. */
export interface JsonString { value: string; start: number; end: number }
export interface JsonMember { name: string; nameStart: number; valueStart: number; valueEnd: number; value: ts.Expression }

export function parseJsonObject(text: string): { sf: ts.JsonSourceFile; root: ts.ObjectLiteralExpression } | null {
  try { JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; } // only strictly valid JSON is read
  const sf = ts.parseJsonText('package.json', text);
  const expr = sf.statements[0]?.expression;
  return expr && ts.isObjectLiteralExpression(expr) ? { sf, root: expr } : null;
}

export function membersOf(sf: ts.JsonSourceFile, obj: ts.ObjectLiteralExpression): JsonMember[] {
  const out: JsonMember[] = [];
  for (const p of obj.properties) {
    if (!ts.isPropertyAssignment(p)) continue;
    const n = p.name;
    const name = ts.isStringLiteral(n) || ts.isIdentifier(n) ? n.text : null;
    if (name === null) continue;
    out.push({ name, nameStart: n.getStart(sf), valueStart: p.initializer.getStart(sf), valueEnd: p.initializer.end, value: p.initializer });
  }
  return out;
}

export function stringValue(e: ts.Expression): string | null {
  return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : null;
}

export function objectValue(e: ts.Expression): ts.ObjectLiteralExpression | null {
  return ts.isObjectLiteralExpression(e) ? e : null;
}
