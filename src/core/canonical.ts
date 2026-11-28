import { createHash } from 'node:crypto';

/**
 * Canonical JSON and SHA-256 (T40, SPEC phase 3 sections 0.3 and 4.3). Used by the fleet ledger, the memory journal and every evidence hash.
 *
 * Rule (the hash rule of fixtures/phase3/fleet/EXPECTED.md): object keys sorted by UTF-16 code unit, no whitespace, strings escaped exactly as
 * JSON.stringify does, numbers finite, `undefined` rejected (also as an object value or an array hole), `null` allowed.
 * Only plain data is accepted: objects (including null-prototype objects), arrays, strings, finite numbers, booleans, null.
 * Dates, Maps, Sets, Buffers, class instances, functions, symbols and bigints are rejected: they have no single canonical form.
 *
 * Errors name the JSON path (for example `$.data.items[2]`) and the kind of problem, never the value.
 */
export class CanonicalError extends Error {
  constructor(message: string, readonly path: string) {
    super(`${message} at ${path}`);
    this.name = 'CanonicalError';
  }
}

const MAX_DEPTH = 200;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function child(path: string, key: string): string {
  return IDENT.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

function isPlainObject(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function encode(value: unknown, path: string, depth: number, stack: Set<object>): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string': return JSON.stringify(value);
    case 'boolean': return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new CanonicalError('a non-finite number is not allowed', path);
      return JSON.stringify(value);
    case 'undefined': throw new CanonicalError('undefined is not allowed', path);
    case 'bigint': throw new CanonicalError('a bigint is not allowed', path);
    case 'function': throw new CanonicalError('a function is not allowed', path);
    case 'symbol': throw new CanonicalError('a symbol is not allowed', path);
    default: break;
  }
  const obj = value as object;
  if (depth > MAX_DEPTH) throw new CanonicalError('nesting is too deep', path);
  if (stack.has(obj)) throw new CanonicalError('a circular reference is not allowed', path);
  stack.add(obj);
  try {
    if (Array.isArray(obj)) {
      const parts: string[] = [];
      for (let i = 0; i < obj.length; i++) {
        if (!(i in obj)) throw new CanonicalError('an array hole is not allowed', `${path}[${i}]`);
        parts.push(encode(obj[i], `${path}[${i}]`, depth + 1, stack));
      }
      return '[' + parts.join(',') + ']';
    }
    if (!isPlainObject(obj)) throw new CanonicalError('only plain objects and arrays are allowed', path);
    const record = obj as Record<string, unknown>;
    const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const k of keys) parts.push(JSON.stringify(k) + ':' + encode(record[k], child(path, k), depth + 1, stack));
    return '{' + parts.join(',') + '}';
  } finally {
    stack.delete(obj);
  }
}

/** The canonical JSON text of a value (rules above). Throws CanonicalError for anything that has no canonical form. */
export function canonicalJson(value: unknown): string {
  return encode(value, '$', 0, new Set());
}

/** Lower-case hexadecimal SHA-256 of a string (hashed as UTF-8), Buffer or Uint8Array. */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

/** sha256Hex(canonicalJson(value)): the hash of a document independent of key order and whitespace. */
export function canonicalSha256(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}
