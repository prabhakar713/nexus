import type { Confidence } from '../core/p3-compat.js';
import { ENV_NAME, healthOf, joinPath, safeLiteral, SENSITIVE_NAME, type LiteralKind } from './literals.js';
import {
  ATTR_KEYS, type Attrs, type AttrsInput, type Category, type HttpScope, type RawItem, type Reason,
} from './types.js';

/**
 * Per-kind whitelist builders (T41, SPEC phase 3 section 0.5 rule SL-2).
 * An item's attributes are never copied from a node: a pattern module hands parsed facts to buildItem, which returns exactly the allowed keys, in the
 * documented order, with every structural literal passed through safeLiteral. An unknown key throws (F1-A40); so does an attribute of the wrong type.
 */
export class WhitelistError extends Error {
  constructor(readonly category: string, readonly key: string) {
    super(`attribute "${key}" is not allowed on a ${category} item`);
    this.name = 'WhitelistError';
  }
}

/** SL-2 runtime guard: the keys of `attrs` must be a subset of the category's key set. Throws WhitelistError naming the key (never a value). */
export function assertWhitelisted(category: string, attrs: object): void {
  const allowed = ATTR_KEYS[category as Category];
  if (allowed === undefined) throw new WhitelistError(category, '(category)');
  for (const key of Object.keys(attrs)) if (!allowed.includes(key)) throw new WhitelistError(category, key);
}

/** Which attributes are structural literals and how each is split (SL-4). */
const LITERAL_FIELDS: Partial<Record<Category, Record<string, LiteralKind>>> = {
  'http-route': { path: 'path', prefix: 'path' },
  'message-consumer': { destination: 'dotted', group: 'name', routingKey: 'dotted' },
  'message-producer': { destination: 'dotted', routingKey: 'dotted' },
  'scheduled-job': { schedule: 'cron', name: 'name' },
  'http-client': { envVar: 'name' },
  'env-var': { name: 'name' },
  'public-export': { name: 'name', definedAt: 'path' },
  'entry-point': { name: 'name', target: 'path', sourceHint: 'path' },
};

export interface BuiltAttrs<C extends Category> {
  attrs: Attrs<C>;
  /** A literal was replaced by "{redacted}" or dropped: the item must be REVIEW (`redacted-literal`) at best. */
  redacted: boolean;
}

function typeCheck(category: string, key: string, value: unknown): void {
  const ok = value === null || value === undefined || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  if (!ok) throw new WhitelistError(category, key);
}

/**
 * Builds the attribute object of one item. Missing optional keys become null (false for booleans where the table says so).
 * `http-route`: `health` is computed from the path BEFORE redaction when it is not given, and `pathRedacted` records a redacted path or prefix.
 * `env-var`: `sensitiveName` is computed from the name when it is not given.
 */
export function buildItem<C extends Category>(category: C, input: AttrsInput<C>): BuiltAttrs<C> {
  const given = input as Record<string, unknown>;
  assertWhitelisted(category, given);
  for (const [k, v] of Object.entries(given)) typeCheck(category, k, v);
  const keys = ATTR_KEYS[category];
  const out: Record<string, unknown> = {};
  let redacted = false;
  const literal: Record<string, LiteralKind> = LITERAL_FIELDS[category] ?? {};
  for (const key of keys) {
    let value = given[key];
    if (value === undefined) value = null;
    if (typeof value === 'string' && literal[key] !== undefined) {
      const safe = safeLiteral(value, literal[key]!);
      if (safe.redacted) redacted = true;
      value = safe.text;
    }
    out[key] = value;
  }
  if (category === 'http-route') {
    if (given.health === undefined) out.health = healthOf(typeof given.path === 'string' ? given.path : null);
    out.pathRedacted = redacted || given.pathRedacted === true;
  }
  if (category === 'env-var') {
    if (given.sensitiveName === undefined) out.sensitiveName = typeof given.name === 'string' && SENSITIVE_NAME.test(given.name);
  }
  if (category === 'entry-point' && (out.sourceHint === null || out.sourceHint === undefined)) delete out.sourceHint;
  if (category === 'http-client' && typeof out.envVar === 'string' && !ENV_NAME.test(out.envVar)) out.envVar = null;
  return { attrs: out as unknown as Attrs<C>, redacted };
}

export interface MakeItemOptions {
  confidence?: Confidence;
  reason?: Reason | null;
}

/**
 * A RawItem from parsed facts. A redacted literal lowers SAFE to REVIEW (`redacted-literal`); REVIEW or UNPROVEN items keep their own reason.
 */
export function makeItem<C extends Category>(
  category: C, kind: string, file: string, line: number, input: AttrsInput<C>, opts: MakeItemOptions = {},
): RawItem<C> {
  const built = buildItem(category, input);
  let confidence: Confidence = opts.confidence ?? 'SAFE';
  let reason: Reason | null = opts.reason ?? null;
  if (confidence === 'SAFE') reason = null;
  if (built.redacted && confidence === 'SAFE') { confidence = 'REVIEW'; reason = 'redacted-literal'; }
  return { category, kind, confidence, reason, file, line: Math.max(1, Math.floor(line)), attrs: built.attrs };
}

/** What a path expression resolved to (context.ts pathOf). */
export type PathRes =
  | { kind: 'static'; value: string }
  | { kind: 'partial'; value: string }
  | { kind: 'dynamic' };

export interface RouteOptions {
  kind: string;
  line: number;
  /** Upper-case method; null for a mount or when the method is not known. */
  method: string | null;
  /** The method expression is not a static string (`app[m](...)`). */
  methodDynamic?: boolean;
  mount?: boolean;
  path: PathRes;
  /** Static prefix text (Fastify register prefix, Koa router prefix, Nest controller prefix) joined in front of the path. */
  prefix?: string | null;
  /** A prefix exists but cannot be resolved: the full path is unknown. */
  prefixDynamic?: boolean;
  scope: HttpScope;
  /** The arguments contain a spread: nothing about the route can be proven. */
  spread?: boolean;
  /** Reason for an unproven receiver (kind decided by the caller). */
  unprovenReceiver?: boolean;
}

/**
 * The confidence ladder of SPEC 1.6 for a route in one place: static -> SAFE, static head and dynamic tail -> REVIEW partial-path, anything
 * unresolvable -> UNPROVEN with the reason of the first failing part (spread, then method, then path).
 */
export function routeItem(file: string, o: RouteOptions): RawItem<'http-route'> {
  let confidence: Confidence = 'SAFE';
  let reason: Reason | null = null;
  let path: string | null = null;
  if (o.spread) { confidence = 'UNPROVEN'; reason = 'spread-arguments'; }
  else if (o.methodDynamic) { confidence = 'UNPROVEN'; reason = 'computed-method'; }
  else if (o.unprovenReceiver) { confidence = 'UNPROVEN'; reason = 'unproven-receiver'; }
  const prefixKnown = !o.prefixDynamic;
  if (o.path.kind !== 'dynamic' && prefixKnown) {
    const hasPrefix = o.prefix !== undefined && o.prefix !== null && o.prefix !== '';
    path = hasPrefix ? joinPath(o.prefix, o.path.value) : o.path.value;
    if (o.path.kind === 'partial' && confidence === 'SAFE') { confidence = 'REVIEW'; reason = 'partial-path'; }
  } else if (confidence === 'SAFE') { confidence = 'UNPROVEN'; reason = 'dynamic-path'; }
  if (o.spread) path = null;
  const input: AttrsInput<'http-route'> = {
    method: o.method, path, scope: o.scope,
    prefix: o.prefix === undefined || o.prefix === '' ? null : o.prefix,
    ...(o.mount === true ? { health: null } : {}),
  };
  return makeItem('http-route', o.kind, file, o.line, input, { confidence, reason });
}
