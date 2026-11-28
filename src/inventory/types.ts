import type { Confidence } from '../core/p3-compat.js';

/**
 * Inventory item model (T41, SPEC phase 3 section 1.3 and 1.4). An item is file, line and a small whitelist of structural attributes.
 * Nothing in here can carry source text: every attribute value is a boolean, a number, a fixed vocabulary word, or a structural literal
 * that went through safeLiteral (literals.ts). New attribute keys need a SPEC change (rule SL-2).
 */
export const CATEGORIES = [
  'http-route', 'message-consumer', 'message-producer', 'scheduled-job', 'datastore-client', 'cache-client',
  'http-client', 'env-var', 'api-spec', 'public-export', 'entry-point', 'unresolved',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const REVIEW_REASONS = [
  'partial-path', 'redacted-literal', 'timer-based-job', 'target-missing', 'script-not-understood', 'import-only', 'star-reexport', 'spec-unreadable',
] as const;
export const UNPROVEN_REASONS = [
  'dynamic-path', 'computed-method', 'computed-property', 'spread-arguments', 'unproven-receiver', 'dynamic-require', 'dynamic-import', 'env-object-escape', 'eval-like',
] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];
export type UnprovenReason = (typeof UNPROVEN_REASONS)[number];
export type Reason = ReviewReason | UnprovenReason;

export type HttpScope = 'app' | 'router' | 'plugin' | 'controller' | 'server';
export type Health = 'liveness' | 'readiness';
export type DestinationKind = 'topic' | 'queue' | 'exchange';
export type UrlSource = 'literal' | 'env' | 'dynamic';
export type ExportKind = 'function' | 'class' | 'value' | 'namespace';
export type EntryKind = 'main' | 'module' | 'bin' | 'exports' | 'script' | 'nest-bootstrap';

/** Attribute shapes as emitted (every key present unless a comment says otherwise). The key order here is the output order. */
export interface AttrsMap {
  'http-route': { method: string | null; path: string | null; scope: HttpScope; prefix: string | null; health: Health | null; pathRedacted: boolean };
  'message-consumer': { destinationKind: DestinationKind; destination: string | null; group: string | null; routingKey: string | null };
  'message-producer': { destinationKind: DestinationKind; destination: string | null; routingKey: string | null };
  'scheduled-job': { schedule: string | null; intervalMs: number | null; name: string | null };
  'datastore-client': { package: string; flavor: string };
  'cache-client': { package: string; flavor: string };
  'http-client': { package: string; method: string | null; urlSource: UrlSource; envVar: string | null };
  'env-var': { name: string | null; hasDefault: boolean | null; sensitiveName: boolean };
  'api-spec': { specKind: 'openapi' | 'swagger'; specVersion: string | null; pathCount: number; operationCount: number };
  'public-export': { name: string; exportKind: ExportKind; arity: number | null; async: boolean | null; definedAt: string | null };
  /** `sourceHint` is absent unless a source file for a missing build output exists. */
  'entry-point': { entryKind: EntryKind; name: string | null; target: string | null; exists: boolean | null; sourceHint?: string };
  unresolved: Record<string, never>;
}
export type Attrs<C extends Category = Category> = AttrsMap[C];

/** What a pattern module hands to buildItem: required keys, and optional keys that default to null / false. */
export interface AttrsInputMap {
  'http-route': { method?: string | null; path?: string | null; scope: HttpScope; prefix?: string | null; health?: Health | null; pathRedacted?: boolean };
  'message-consumer': { destinationKind: DestinationKind; destination?: string | null; group?: string | null; routingKey?: string | null };
  'message-producer': { destinationKind: DestinationKind; destination?: string | null; routingKey?: string | null };
  'scheduled-job': { schedule?: string | null; intervalMs?: number | null; name?: string | null };
  'datastore-client': { package: string; flavor: string };
  'cache-client': { package: string; flavor: string };
  'http-client': { package: string; method?: string | null; urlSource: UrlSource; envVar?: string | null };
  'env-var': { name: string | null; hasDefault: boolean | null; sensitiveName?: boolean };
  'api-spec': { specKind: 'openapi' | 'swagger'; specVersion: string | null; pathCount: number; operationCount: number };
  'public-export': { name: string; exportKind: ExportKind; arity?: number | null; async?: boolean | null; definedAt?: string | null };
  'entry-point': { entryKind: EntryKind; name?: string | null; target?: string | null; exists?: boolean | null; sourceHint?: string | null };
  unresolved: Record<string, never>;
}
export type AttrsInput<C extends Category = Category> = AttrsInputMap[C];

/** Output key order and the closed key set per category (SPEC 1.4). */
export const ATTR_KEYS: Record<Category, readonly string[]> = {
  'http-route': ['method', 'path', 'scope', 'prefix', 'health', 'pathRedacted'],
  'message-consumer': ['destinationKind', 'destination', 'group', 'routingKey'],
  'message-producer': ['destinationKind', 'destination', 'routingKey'],
  'scheduled-job': ['schedule', 'intervalMs', 'name'],
  'datastore-client': ['package', 'flavor'],
  'cache-client': ['package', 'flavor'],
  'http-client': ['package', 'method', 'urlSource', 'envVar'],
  'env-var': ['name', 'hasDefault', 'sensitiveName'],
  'api-spec': ['specKind', 'specVersion', 'pathCount', 'operationCount'],
  'public-export': ['name', 'exportKind', 'arity', 'async', 'definedAt'],
  'entry-point': ['entryKind', 'name', 'target', 'exists', 'sourceHint'],
  unresolved: [],
};

/** One inventory record before sorting and numbering. `file` is relative and "/"-separated. */
export interface RawItem<C extends Category = Category> {
  category: C;
  kind: string;
  confidence: Confidence;
  reason: Reason | null;
  file: string;
  line: number;
  attrs: Attrs<C>;
}

export interface Item<C extends Category = Category> extends RawItem<C> {
  id: string;
}

/** A condition that stops the whole run with exit 2 (invalid package.json, unreadable directory): the message is safe to print. */
export class InventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InventoryError';
  }
}

export type PatternEvidence = 'verified' | 'second-hand';

/** A pattern module (SPEC 1.6): self-contained, knows nothing about the others. All start as second-hand (SPEC 0.8). */
export interface PatternModule {
  id: string;
  evidence: PatternEvidence;
  /** `<package>@<version>` once the call shapes were confirmed against published documentation or installed .d.ts files; null otherwise. */
  confirmedAgainst: string | null;
  /** Packages whose import or require makes this module's shapes relevant. */
  packages: readonly string[];
  match(ctx: import('./context.js').FileCtx): RawItem[];
}
