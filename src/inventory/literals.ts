import { containsCanary } from '../core/egress.js';
import type { Health } from './types.js';

/**
 * Structural literals (T41, SPEC phase 3 section 0.5, rules SL-1 to SL-6).
 * Only route paths, topic/queue/exchange/routing-key names, cron expressions, env var names, package names, export names and file paths may leave a
 * source file, and only after safeLiteral. A literal that looks like a secret loses that segment ("{redacted}"); a literal that cannot be made safe is dropped.
 */

/** SL-3: longest structural literal that is emitted. */
export const MAX_LITERAL = 200;

/** The route parameter shapes of Express/Koa (`:id`), Hapi/OpenAPI/Nest style (`{id}`), and the wildcard. */
export function isParamSegment(segment: string): boolean {
  return segment === '*' || segment.startsWith(':') || (segment.includes('{') && segment.includes('}')) || segment === '**';
}

const SECRET_PREFIXES = ['sk_', 'pk_', 'ghp_', 'gho_', 'AKIA', 'eyJ', 'xoxb-', 'xoxp-', 'glpat-', 'Bearer'] as const;

/** SL-4: a segment that looks like a credential, an access key, a hash or a long token. Parameter segments are never secret-like unless they carry a canary. */
export function isSecretLike(segment: string): boolean {
  if (containsCanary(segment)) return true;
  if (isParamSegment(segment)) return false;
  if (segment.length >= 24 && /^[A-Za-z0-9_-]+$/.test(segment) && /[A-Za-z]/.test(segment) && /[0-9]/.test(segment)) return true;
  if (/^[0-9a-fA-F]{32,}$/.test(segment)) return true;
  if (/^[A-Za-z0-9+/_-]{40,}={0,2}$/.test(segment)) return true;
  return SECRET_PREFIXES.some((p) => segment.startsWith(p));
}

/** What the literal is, which decides how it is split into segments (SL-4). */
export type LiteralKind =
  /** Split on "/" (route paths, file paths); a "?" and everything after it is dropped (SL-5). */
  | 'path'
  /** Split on "/" and "." (topics, queues, exchanges, routing keys). */
  | 'dotted'
  /** One segment (env var names, export names, group names, job names). */
  | 'name'
  /** Only the general rules (cron expressions contain blanks and "*"). */
  | 'cron';

export interface SafeLiteral {
  /** The literal to emit, or null when it cannot be emitted. */
  text: string | null;
  /** True when a segment was replaced or the whole literal was dropped. */
  redacted: boolean;
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const URL_USERINFO = /:\/\/[^/\s?#]*@/;

/** SL-3 to SL-5 in one place. The caller makes the item REVIEW (`redacted-literal`) when `redacted` is true. */
export function safeLiteral(value: string, kind: LiteralKind): SafeLiteral {
  if (value.length > MAX_LITERAL || CONTROL_CHARS.test(value) || URL_USERINFO.test(value)) return { text: null, redacted: true };
  let text = value;
  if (kind === 'path') {
    const q = text.indexOf('?');
    if (q >= 0) text = text.slice(0, q);
  }
  if (kind === 'cron') return containsCanary(text) ? { text: null, redacted: true } : { text, redacted: false };
  let redacted = false;
  const mark = (seg: string): string => {
    if (!isSecretLike(seg)) return seg;
    redacted = true;
    return '{redacted}';
  };
  if (kind === 'name') text = mark(text);
  else if (kind === 'path') text = text.split('/').map(mark).join('/');
  else text = text.split(/([/.])/).map((part, i) => (i % 2 === 1 ? part : mark(part))).join('');
  if (!redacted && containsCanary(text)) return { text: null, redacted: true };
  return { text, redacted };
}

const LIVENESS = new Set(['health', 'healthz', 'live', 'livez', 'liveness', 'ping', 'alive']);
const READINESS = new Set(['ready', 'readyz', 'readiness']);

/**
 * Health endpoint kind from the last path segment, case-insensitive, parameter segments removed (SPEC 1.4). `status` is deliberately not health.
 * Computed from the path before redaction and before `--literals none` drops it.
 */
export function healthOf(path: string | null): Health | null {
  if (path === null) return null;
  const q = path.indexOf('?');
  const segments = (q >= 0 ? path.slice(0, q) : path).split('/').filter((s) => s !== '' && !isParamSegment(s));
  const last = segments.length === 0 ? undefined : segments[segments.length - 1]!.toLowerCase();
  if (last === undefined) return null;
  if (LIVENESS.has(last)) return 'liveness';
  if (READINESS.has(last)) return 'readiness';
  return null;
}

/** Joins path pieces: leading "/", single slashes, no trailing slash except for the root. "/" under a prefix is the prefix itself. */
export function joinPath(...parts: Array<string | null | undefined>): string {
  const pieces = parts.filter((p): p is string => p !== null && p !== undefined && p !== '');
  const joined = '/' + pieces.join('/');
  const collapsed = joined.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') || '/' : collapsed;
}

/** A name is an identifier-like env var name (used for `envVar` and for deciding whether a name is worth a sensitiveName check). */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** SPEC 1.4: env var names that look like they hold a credential. */
export const SENSITIVE_NAME = /token|secret|passw(or)?d|pwd|key|credential|cert|auth/i;
