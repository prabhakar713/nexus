import { lstatSync, statSync } from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';
import { newAnalysisProject } from '../core/project.js';
import { buildCoverage, decideVerdict, readSourceFile, NEXUS_VERSION, SOURCE_GLOB, SOURCE_IGNORE, type Coverage, type Verdict } from '../core/p3-compat.js';
import { createFileCtx } from './context.js';
import { clients } from './patterns/clients.js';
import { env } from './patterns/env.js';
import { httpExpress } from './patterns/http-express.js';
import { httpFastify } from './patterns/http-fastify.js';
import { httpHapi } from './patterns/http-hapi.js';
import { httpKoa } from './patterns/http-koa.js';
import { httpNest } from './patterns/http-nest.js';
import { httpUnproven } from './patterns/http-unproven.js';
import { jobs } from './patterns/jobs.js';
import { messagingAmqplib } from './patterns/messaging-amqplib.js';
import { messagingIbmmq } from './patterns/messaging-ibmmq.js';
import { messagingKafkajs } from './patterns/messaging-kafkajs.js';
import { messagingRdkafka } from './patterns/messaging-rdkafka.js';
import { unresolved } from './patterns/unresolved.js';
import { readOpenApi } from './readers/openapi.js';
import { readPackageJson } from './readers/package-json.js';
import { ExportReader } from './readers/exports.js';
import { CATEGORIES, type Category, type Item, type PatternModule, type RawItem } from './types.js';

/**
 * The ordered pattern modules (SPEC phase 3 section 1.6) and `buildInventory(dir, options)`: list the source files, parse each one in memory (nothing is imported or executed),
 * run every module on it, run the readers (package.json, OpenAPI, public exports), then filter, sort, number and score.
 * A new framework is one new file plus one line in MODULES. `http-unproven` must stay last: it reports the route-like calls no other module claimed.
 */
export const MODULES: readonly PatternModule[] = [
  httpExpress, httpKoa, httpFastify, httpNest, httpHapi,
  messagingKafkajs, messagingAmqplib, messagingIbmmq, messagingRdkafka,
  jobs, clients, env, unresolved,
  httpUnproven,
];

export type KindOption = 'auto' | 'service' | 'library';
export type LiteralsOption = 'safe' | 'none';

export interface InventoryOptions {
  kind: KindOption;
  literals: LiteralsOption;
  includeTests: boolean;
  /** Restrict the emitted items to these categories; null = all. */
  categories: readonly Category[] | null;
  /** TEST ONLY (F1-A34): may add or replace raw items before sorting, for example a poisoned item for the egress filter test. */
  testHook?: (items: RawItem[]) => RawItem[];
}

export interface SkippedEntry { file: string; reason: 'too-large' | 'not-utf8' | 'symlink' }
export interface ErrorEntry { file: string; code: 'PARSE_ERROR' | 'ANALYSIS_ERROR' | 'READ_ERROR' }

export interface InventoryDoc {
  schema: 1;
  kind: 'nexus-inventory';
  nexusVersion: string;
  service: { dirName: string; packageName: string | null; kind: 'service' | 'library' | 'unknown'; nodeDeclared: string | null; moduleType: 'module' | 'commonjs' };
  summary: {
    total: number;
    byCategory: Record<Category, number>;
    byConfidence: Record<'SAFE' | 'REVIEW' | 'UNPROVEN', number>;
    health: string[];
    envVarNames: string[];
    patternEvidence: { 'second-hand': number; verified: number };
  };
  items: Item[];
  coverage: Coverage;
  verdict: Verdict;
  complete: boolean;
  skipped: SkippedEntry[];
  errors: ErrorEntry[];
}

export interface InventoryResult {
  doc: InventoryDoc;
  /** Informational lines for stderr (no package.json, workspaces present). */
  notes: string[];
}

const TEST_EXCLUDES = ['**/test/**', '**/tests/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*'];
const ALWAYS_EXCLUDES = ['**/examples/**', '**/example/**', '**/fixtures/**'];

const cmp = (a: string | null | undefined, b: string | null | undefined): number => {
  const x = a ?? null;
  const y = b ?? null;
  if (x === y) return 0;
  if (x === null) return -1;
  if (y === null) return 1;
  return x < y ? -1 : 1;
};
const pick = (item: RawItem, key: string): string | null => {
  const v = (item.attrs as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : null;
};

export function compareItems(a: RawItem, b: RawItem): number {
  const ca = CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category);
  if (ca !== 0) return ca;
  return cmp(a.file, b.file) || a.line - b.line || cmp(a.kind, b.kind) || cmp(pick(a, 'method'), pick(b, 'method')) || cmp(pick(a, 'name'), pick(b, 'name')) || cmp(pick(a, 'path'), pick(b, 'path'))
    || cmp(a.confidence, b.confidence) || cmp(a.reason, b.reason) || cmp(JSON.stringify(a.attrs), JSON.stringify(b.attrs));
}

/** Source files of the project, relative and sorted; symbolic links are kept (they are reported as skipped), directories are not. */
export function listInventoryFiles(root: string, includeTests: boolean): string[] {
  const ignore = [...SOURCE_IGNORE, ...ALWAYS_EXCLUDES, ...(includeTests ? [] : TEST_EXCLUDES)];
  const found = fg.sync(SOURCE_GLOB, { cwd: root, ignore, onlyFiles: false, followSymbolicLinks: false });
  const keep = found.filter((rel) => {
    try {
      const st = lstatSync(path.join(root, rel));
      if (st.isDirectory()) return false;
      if (st.isSymbolicLink()) { try { return !statSync(path.join(root, rel)).isDirectory(); } catch { return true; } }
      return true;
    } catch { return false; }
  });
  return keep.sort(cmp as (a: string, b: string) => number);
}

const SKIP_REASONS: Record<string, SkippedEntry['reason']> = { 'symbolic link': 'symlink', 'larger than 2 MiB': 'too-large', 'not valid UTF-8': 'not-utf8' };

function applyLiteralsNone(item: RawItem): RawItem {
  const a = { ...(item.attrs as Record<string, unknown>) };
  switch (item.category) {
    case 'http-route': a.path = null; a.prefix = null; break; // health was computed before and is kept
    case 'message-consumer': a.destination = null; a.routingKey = null; a.group = null; break;
    case 'message-producer': a.destination = null; a.routingKey = null; break;
    case 'scheduled-job': a.schedule = null; break;
    default: break;
  }
  return { ...item, attrs: a as RawItem['attrs'] };
}

export function buildInventory(dir: string, options: InventoryOptions): InventoryResult {
  const root = path.resolve(dir);
  const notes: string[] = [];
  const pkg = readPackageJson(root);
  if (!pkg.present) notes.push('no package.json');
  if (pkg.workspaces) notes.push('workspaces present: run inventory per package');

  const files = listInventoryFiles(root, options.includeTests);
  const skipped: SkippedEntry[] = [];
  const errors: ErrorEntry[] = [];
  const erroredFiles = new Set<string>();
  const raw: RawItem[] = [];
  const project = newAnalysisProject();

  for (const rel of files) {
    let read: ReturnType<typeof readSourceFile>;
    try { read = readSourceFile(path.join(root, rel)); } catch { errors.push({ file: rel, code: 'READ_ERROR' }); erroredFiles.add(rel); continue; }
    if (read.status === 'skipped') { skipped.push({ file: rel, reason: SKIP_REASONS[read.reason] ?? 'not-utf8' }); continue; }
    const sf = project.createSourceFile('/' + rel, read.text, { overwrite: true });
    try {
      const diagnostics = (sf.compilerNode as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
      if (diagnostics.length > 0) { errors.push({ file: rel, code: 'PARSE_ERROR' }); erroredFiles.add(rel); continue; }
      const ctx = createFileCtx(rel, sf);
      for (const m of MODULES) {
        try { raw.push(...m.match(ctx)); } catch { if (!erroredFiles.has(rel)) { errors.push({ file: rel, code: 'ANALYSIS_ERROR' }); erroredFiles.add(rel); } }
      }
    } finally {
      project.removeSourceFile(sf);
    }
  }

  // readers
  raw.push(...pkg.items, ...readOpenApi(root));
  const hasServiceItem = raw.some((i) => i.category === 'http-route' || i.category === 'message-consumer' || i.category === 'scheduled-job');
  const detected: 'service' | 'library' | 'unknown' = hasServiceItem ? 'service' : pkg.libraryFields ? 'library' : 'unknown';
  const kind: 'service' | 'library' | 'unknown' = options.kind === 'auto' ? detected : options.kind;
  if (kind === 'library') {
    const reader = new ExportReader(root);
    for (const t of pkg.exportTargets) raw.push(...reader.itemsOf(t));
  }
  const all = options.testHook === undefined ? raw : options.testHook(raw);

  all.sort(compareItems);
  const sorted = options.literals === 'none' ? all.map(applyLiteralsNone) : all;
  const wanted = options.categories === null ? sorted : sorted.filter((i) => options.categories!.includes(i.category));
  const width = Math.max(3, String(wanted.length).length);
  const items: Item[] = wanted.map((i, n) => ({ id: `INV-${String(n + 1).padStart(width, '0')}`, ...i }));

  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<Category, number>;
  for (const i of items) byCategory[i.category]++;
  const byConfidence = { SAFE: 0, REVIEW: 0, UNPROVEN: 0 };
  for (const i of items) byConfidence[i.confidence]++;
  const health = items.filter((i) => (i.attrs as Record<string, unknown>).health != null).map((i) => i.id);
  const envVarNames = [...new Set(items.filter((i) => i.category === 'env-var').map((i) => pick(i, 'name')).filter((n): n is string => n !== null))].sort(cmp as (a: string, b: string) => number);
  const evidence = { 'second-hand': 0, verified: 0 };
  for (const m of MODULES) evidence[m.evidence]++;

  const filesCov = { total: files.length, analysed: files.length - skipped.length - erroredFiles.size, skipped: skipped.length, errored: erroredFiles.size };
  const coverage = buildCoverage(items, filesCov);
  // The verdict never forgets an UNPROVEN item or an unread file that a --category filter hides.
  const unprovenAnywhere = sorted.filter((i) => i.confidence === 'UNPROVEN').length;
  const { verdict, complete } = decideVerdict({ resolvedFindings: byConfidence.SAFE + byConfidence.REVIEW, unproven: unprovenAnywhere, skipped: skipped.length, errored: erroredFiles.size });

  skipped.sort((a, b) => cmp(a.file, b.file));
  errors.sort((a, b) => cmp(a.file, b.file) || cmp(a.code, b.code));
  const doc: InventoryDoc = {
    schema: 1,
    kind: 'nexus-inventory',
    nexusVersion: NEXUS_VERSION,
    service: { dirName: path.basename(root), packageName: pkg.name, kind, nodeDeclared: pkg.nodeDeclared, moduleType: pkg.moduleType },
    summary: { total: items.length, byCategory, byConfidence, health, envVarNames, patternEvidence: evidence },
    items,
    coverage,
    verdict,
    complete,
    skipped,
    errors,
  };
  return { doc, notes };
}
