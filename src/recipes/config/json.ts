import { ts } from 'ts-morph';

/**
 * JSON files are read with the TypeScript JSON parser for POSITIONS only (ts.parseJsonText) and are never re-serialised.
 * A file that is not strict JSON (JSON.parse throws) is not analysed: a broken package.json is reported by the other commands.
 */
export interface JsonDoc { sf: ts.JsonSourceFile; root: ts.ObjectLiteralExpression }

export function parseJsonDoc(text: string): JsonDoc | null {
  try { JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; }
  const sf = ts.parseJsonText('x.json', text);
  if (((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).length > 0) return null; // not in the public typings; JSON.parse above already proved strict JSON
  const expr = sf.statements[0]?.expression;
  return expr && ts.isObjectLiteralExpression(expr) ? { sf, root: expr } : null;
}

function keyOf(p: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(p)) return null;
  return ts.isStringLiteral(p.name) || ts.isIdentifier(p.name) ? p.name.text : null;
}

/** Every property of `obj` with this key (a duplicate key is possible in hand-edited JSON; callers treat more than one as REVIEW). */
export function propsNamed(obj: ts.ObjectLiteralExpression, name: string): ts.PropertyAssignment[] {
  return obj.properties.filter((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && keyOf(p) === name);
}

export function objectValue(p: ts.PropertyAssignment): ts.ObjectLiteralExpression | null {
  return ts.isObjectLiteralExpression(p.initializer) ? p.initializer : null;
}

/**
 * The text between the quotes of a string literal, with its offsets. Null when the literal holds an escape sequence
 * (the inner text is then not the value, so no range-bounded edit of it can be proven).
 */
export function inner(doc: JsonDoc, lit: ts.StringLiteral | ts.Node): { start: number; end: number; raw: string } | null {
  if (!ts.isStringLiteral(lit)) return null;
  const start = lit.getStart(doc.sf) + 1;
  const end = lit.end - 1;
  const raw = doc.sf.text.slice(start, end);
  if (raw.includes('\\') || raw !== lit.text) return null;
  return { start, end, raw };
}
