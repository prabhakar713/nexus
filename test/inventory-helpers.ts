import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import type { CommandResult } from '../src/core/cmd.js';
import { runInventory, type InventoryArgs } from '../src/commands/inventory.js';
import type { InventoryDoc } from '../src/inventory/registry.js';
import type { Item } from '../src/inventory/types.js';
import { fixturePath, tempDir } from './phase3-helpers.js';

/** Shared helpers of the inventory tests (T41). Not a test file. */

export type Files = Record<string, string | Buffer>;

/** A temp service directory with the given files. A minimal package.json is added unless `files` has one (or `pkg` is false). */
export function makeDir(files: Files, opts: { pkg?: object | false; name?: string } = {}): string {
  const dir = tempDir('nx-inv-', opts.name ?? 'svc');
  const all: Files = { ...files };
  if (!('package.json' in all) && opts.pkg !== false) all['package.json'] = JSON.stringify(opts.pkg ?? { name: 'generated-service', version: '1.0.0' }, null, 2) + '\n';
  for (const [rel, content] of Object.entries(all)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

export function inv(dir: string, extra: Partial<InventoryArgs> = {}): CommandResult {
  return runInventory({ dir, ...extra });
}

/** The parsed document of a json run (the run itself may exit 0, 1 or 2). */
export function docOf(dir: string, extra: Partial<InventoryArgs> = {}): InventoryDoc {
  const r = inv(dir, extra);
  if (r.stdout === undefined) throw new Error('no document: ' + JSON.stringify(r));
  return r.stdout as InventoryDoc;
}

export const fixtureDocument = (name: string, extra: Partial<InventoryArgs> = {}): InventoryDoc => docOf(fixturePath(name), extra);

/** Items of a generated service defined by `files`. */
export function itemsOf(files: Files, extra: Partial<InventoryArgs> = {}): Item[] {
  return docOf(makeDir(files), extra).items;
}

export const attrsOf = (i: Item): Record<string, unknown> => i.attrs as Record<string, unknown>;

export interface Want {
  category?: Item['category'];
  kind?: string;
  confidence?: Item['confidence'];
  reason?: string | null;
  file?: string;
  line?: number;
  attrs?: Record<string, unknown>;
}

/** The items matching a partial description. */
export function find(items: Item[], want: Want): Item[] {
  return items.filter((i) => {
    if (want.category !== undefined && i.category !== want.category) return false;
    if (want.kind !== undefined && i.kind !== want.kind) return false;
    if (want.confidence !== undefined && i.confidence !== want.confidence) return false;
    if (want.reason !== undefined && i.reason !== want.reason) return false;
    if (want.file !== undefined && i.file !== want.file) return false;
    if (want.line !== undefined && i.line !== want.line) return false;
    if (want.attrs !== undefined) for (const [k, v] of Object.entries(want.attrs)) if (attrsOf(i)[k] !== v) return false;
    return true;
  });
}

/** Asserts that exactly `count` (default 1) items match. The failure message lists the items. */
export function expectItem(items: Item[], want: Want, count = 1): void {
  const found = find(items, want);
  expect(found.length, `expected ${count} item(s) like ${JSON.stringify(want)} among:\n${items.map(brief).join('\n')}`).toBe(count);
}

export function brief(i: Item): string {
  return `${i.id} ${i.category} ${i.kind} ${i.confidence} ${i.reason ?? '-'} ${i.file}:${i.line} ${JSON.stringify(i.attrs)}`;
}

/** Compact one-line views for table-driven tests: `METHOD path` for routes. */
export const routes = (items: Item[]): string[] =>
  items.filter((i) => i.category === 'http-route').map((i) => `${attrsOf(i).method ?? '*'} ${attrsOf(i).path ?? '?'}`);

// ---- EXPECTED.md tables (per-fixture tests) ----

export interface ExpectedRow {
  id: string;
  category: string;
  kind: string;
  confidence: string;
  /** undefined when the table has no reason column; null when the cell is empty. */
  reason: string | null | undefined;
  file: string;
  line: number;
  attrs: string;
}

function splitRow(line: string): string[] {
  const placeholder = '\u0001';
  const cells = line.replace(/\\\|/g, placeholder).split('|').map((c) => c.replace(new RegExp(placeholder, 'g'), '|').trim());
  return cells.slice(1, cells.length - 1);
}

/** The first item table of a fixture's EXPECTED.md (rows that start with `| INV-`). */
export function parseExpected(fixture: string): ExpectedRow[] {
  const text = readFileSync(fixturePath(fixture, 'EXPECTED.md'), 'utf8').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const headerIndex = lines.findIndex((l) => /^\|\s*id\s*\|\s*category\s*\|/.test(l));
  if (headerIndex < 0) return [];
  const header = splitRow(lines[headerIndex]!).map((h) => h.toLowerCase());
  const hasReason = header.includes('reason');
  const rows: ExpectedRow[] = [];
  for (let i = headerIndex + 2; i < lines.length && lines[i]!.startsWith('|'); i++) {
    const cells = splitRow(lines[i]!);
    if (!/^INV-\d+$/.test(cells[0] ?? '')) continue;
    const fileLine = cells[hasReason ? 5 : 4]!.replace(/`/g, '');
    const cut = fileLine.lastIndexOf(':');
    rows.push({
      id: cells[0]!,
      category: cells[1]!,
      kind: cells[2]!,
      confidence: cells[3]!.replace(/\*/g, ''),
      reason: hasReason ? (cells[4]! === '' ? null : cells[4]!) : undefined,
      file: fileLine.slice(0, cut),
      line: Number(fileLine.slice(cut + 1)),
      attrs: (cells[hasReason ? 6 : 5] ?? '').replace(/\*\*/g, ''),
    });
  }
  return rows;
}

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'ALL'];

/** The facts stated in the free-text `attrs` cell of an EXPECTED row, as `[attr, expected value]` pairs. Only facts that the cell states are returned. */
export function expectedFacts(row: ExpectedRow): Array<[string, unknown]> {
  const t = row.attrs;
  const facts: Array<[string, unknown]> = [];
  const bool = (name: string): void => { const m = new RegExp(`\\b${name} (true|false)\\b`).exec(t); if (m) facts.push([name, m[1] === 'true']); };
  const quoted = (name: string): void => {
    const m = new RegExp(`\\b${name} \`([^\`]+)\``).exec(t);
    if (m) facts.push([name, m[1]]);
    else if (new RegExp(`\\b${name} null\\b`).test(t)) facts.push([name, null]);
  };
  if (row.category === 'http-route') {
    const first = /^(?:method )?(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|ALL|null)\b/.exec(t) ?? /\bmethod (null)\b/.exec(t);
    if (first && (METHODS.includes(first[1]!) || first[1] === 'null')) facts.push(['method', first[1] === 'null' ? null : first[1]]);
    const explicit = /\bpath `([^`]+)`/.exec(t);
    const firstTick = /`([^`]+)`/.exec(t);
    if (explicit) facts.push(['path', explicit[1]]);
    else if (/\bpath null\b/.test(t)) facts.push(['path', null]);
    else if (firstTick) facts.push(['path', firstTick[1]]);
    const scope = /\bscope (\w+)/.exec(t);
    if (scope) facts.push(['scope', scope[1]]);
    const prefix = /\bprefix `([^`]+)`/.exec(t);
    if (prefix) facts.push(['prefix', prefix[1]]);
    else if (/\bprefix null\b/.test(t)) facts.push(['prefix', null]);
    const health = /\bhealth (liveness|readiness|null)\b/.exec(t);
    if (health) facts.push(['health', health[1] === 'null' ? null : health[1]]);
    if (/\bpathRedacted true\b/.test(t)) facts.push(['pathRedacted', true]);
  }
  if (row.category === 'env-var') {
    const name = /^`([A-Z_0-9]+)`/.exec(t) ?? /\bname `([A-Z_0-9]+)`/.exec(t);
    if (name) facts.push(['name', name[1]]);
    else if (/\bname null\b/.test(t)) facts.push(['name', null]);
    bool('hasDefault');
    bool('sensitiveName');
  }
  if (row.category === 'datastore-client' || row.category === 'cache-client' || row.category === 'http-client') {
    const pkg = /\bpackage (\S+?)(?:,|$| )/.exec(t);
    if (pkg) facts.push(['package', pkg[1]]);
    const flavor = /\bflavor (\w+)/.exec(t);
    if (flavor) facts.push(['flavor', flavor[1]]);
    const urlSource = /\burlSource (\w+)/.exec(t);
    if (urlSource) facts.push(['urlSource', urlSource[1]]);
    quoted('envVar');
    const method = /\bmethod (GET|POST|PUT|DELETE|PATCH)\b/.exec(t);
    if (method) facts.push(['method', method[1]]);
  }
  if (row.category === 'message-consumer' || row.category === 'message-producer') {
    const dk = /\bdestinationKind (\w+)/.exec(t);
    if (dk) facts.push(['destinationKind', dk[1]]);
    const dest = /\bdestination `([^`]+)`/.exec(t) ?? /\b(?:topic|queue) `([^`]+)`/.exec(t);
    if (dest) facts.push(['destination', dest[1]]);
    quoted('group');
    quoted('routingKey');
  }
  if (row.category === 'scheduled-job') {
    const schedule = /\bschedule `([^`]+)`/.exec(t);
    if (schedule) facts.push(['schedule', schedule[1]]);
    else if (/\bschedule null\b/.test(t)) facts.push(['schedule', null]);
    const interval = /\bintervalMs (\d+)/.exec(t);
    if (interval) facts.push(['intervalMs', Number(interval[1])]);
  }
  if (row.category === 'api-spec') {
    const v = /\bspecVersion `([^`]+)`/.exec(t);
    if (v) facts.push(['specVersion', v[1]]);
    const pc = /\bpathCount (\d+)/.exec(t);
    if (pc) facts.push(['pathCount', Number(pc[1])]);
    const oc = /\boperationCount (\d+)/.exec(t);
    if (oc) facts.push(['operationCount', Number(oc[1])]);
  }
  if (row.category === 'entry-point') {
    const target = /\btarget `([^`]+)`/.exec(t);
    if (target) facts.push(['target', target[1]]);
    else if (/\btarget null\b/.test(t)) facts.push(['target', null]);
    bool('exists');
    const name = /\bname `([^`]+)`/.exec(t);
    if (name) facts.push(['name', name[1]]);
    const hint = /\bsourceHint `([^`]+)`/.exec(t);
    if (hint) facts.push(['sourceHint', hint[1]]);
  }
  if (row.category === 'public-export') {
    const name = /^`([^`]+)`/.exec(t) ?? /\bname `([^`]+)`/.exec(t);
    if (name) facts.push(['name', name[1]]);
    const kind = /\bexportKind (\w+)|`[^`]+`, (function|class|value|namespace)\b/.exec(t);
    const ek = kind?.[1] ?? kind?.[2];
    if (ek) facts.push(['exportKind', ek]);
    const arity = /\barity (\d+|null)/.exec(t);
    if (arity) facts.push(['arity', arity[1] === 'null' ? null : Number(arity[1])]);
    const async_ = /\basync (true|false|null)/.exec(t);
    if (async_) facts.push(['async', async_[1] === 'null' ? null : async_[1] === 'true']);
    const defined = /\bdefinedAt `([^`]+)`/.exec(t);
    if (defined) facts.push(['definedAt', defined[1]]);
  }
  return facts;
}
