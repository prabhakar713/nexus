import { egressCheck, egressRefusal } from '../core/egress.js';
import type { InventoryDoc } from './registry.js';
import type { Item } from './types.js';

/**
 * Writers for the three formats (SPEC phase 3 section 1.5) and the egress gate (SL-8). `renderDocument` returns text for jsonl and csv and the pretty JSON text for json;
 * `guardEgress` runs the strict egress check on the document object AND on the final text, so nothing is written or printed when either hits.
 */
export type Format = 'json' | 'jsonl' | 'csv';
export const FORMATS: readonly Format[] = ['json', 'jsonl', 'csv'];

export const CSV_HEADER = ['id', 'category', 'kind', 'confidence', 'reason', 'file', 'line', 'method', 'path', 'destination', 'name', 'detail'] as const;

/** One CSV cell: formula guard (a leading `=`, `+`, `-`, `@`, tab or CR gets a `'` prefix), then RFC 4180 quoting. */
export function csvCell(value: string | number | boolean | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const asText = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export function csvRow(item: Item): string {
  const a = item.attrs as Record<string, unknown>;
  const used = new Set<string>();
  const take = (key: string): string | null => { const v = asText(a[key]); if (v !== null) used.add(key); return v; };
  const method = take('method');
  const pathValue = take('path');
  const destination = take('destination') ?? take('schedule') ?? take('intervalMs');
  const name = take('name') ?? take('package');
  const detail = Object.keys(a).filter((k) => !used.has(k) && k !== 'method' && k !== 'path').sort()
    .map((k) => `${k}=${asText(a[k]) ?? ''}`).join(';');
  return [item.id, item.category, item.kind, item.confidence, item.reason, item.file, item.line, method, pathValue, destination, name, detail].map(csvCell).join(',');
}

export function renderCsv(doc: InventoryDoc): string {
  return [CSV_HEADER.join(','), ...doc.items.map(csvRow)].join('\r\n') + '\r\n';
}

export function renderJsonl(doc: InventoryDoc): string {
  const lines: unknown[] = [
    { type: 'header', schema: doc.schema, kind: doc.kind, nexusVersion: doc.nexusVersion, service: doc.service },
    ...doc.items.map((i) => ({ type: 'item', ...i })),
    { type: 'summary', summary: doc.summary, coverage: doc.coverage, verdict: doc.verdict, complete: doc.complete, skipped: doc.skipped, errors: doc.errors },
  ];
  return lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
}

export function renderJson(doc: InventoryDoc): string {
  return JSON.stringify(doc, null, 2) + '\n';
}

export function renderDocument(doc: InventoryDoc, format: Format): string {
  return format === 'csv' ? renderCsv(doc) : format === 'jsonl' ? renderJsonl(doc) : renderJson(doc);
}

/** null when the output may be written; otherwise the refusal line (field path, never the value). */
export function guardEgress(doc: InventoryDoc, text: string): string | null {
  const onObject = egressCheck(doc, { mode: 'strict' });
  if (!onObject.ok) return egressRefusal(onObject);
  const onText = egressCheck(text, { mode: 'strict' });
  if (!onText.ok) return egressRefusal(onText);
  return null;
}
