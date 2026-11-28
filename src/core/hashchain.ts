import { canonicalJson, sha256Hex } from './canonical.js';
import { egressCheck } from './egress.js';

/**
 * Hash-chained, append-only JSON Lines (T40, SPEC phase 3 section 4.3). Shared by the fleet ledger (F4) and the memory journal (F5).
 *
 * One line = canonicalJson(entry) + "\n"; entry = { v: 1, seq, ts, actor, event, [service], data, prev, hash }.
 *  - seq starts at 1 and grows by exactly 1; prev of entry 1 is GENESIS_PREV (64 zeros), otherwise the hash of the previous entry.
 *  - hash = sha256Hex(canonicalJson(entry without "hash")). The hash covers the parsed content, not the raw bytes.
 *  - Reading: a trailing "\r" is stripped (CRLF accepted); a UTF-8 byte-order mark is rejected; blank lines are rejected except one final newline;
 *    a line over 64 KiB is rejected.
 *  - A prefix of a valid chain is structurally valid (`verifyChain` returns ok). Truncation of the tail is not visible from the file alone.
 *    `fleet verify` therefore refuses a chain that has no external anchor (SEC-013): the anchor is a hash stored outside the ledger
 *    (a ticket, a second copy). Supplying the head of the file being checked is not that anchor. NEXUS cannot keep a copy the operator cannot rewrite.
 *
 * Pure: no file system access. Callers read the file, call verifyChain, and write the line returned by appendEntry.
 * The verify result never repeats a value from a line: details carry numbers and field names only.
 */

export const GENESIS_PREV = '0'.repeat(64);
export const MAX_LINE_BYTES = 64 * 1024;
export const CHAIN_VERSION = 1;

/** Problems verifyChain reports. */
export type VerifyCode = 'CHAIN_BROKEN' | 'SEQ_GAP' | 'PREV_MISMATCH' | 'LEDGER_FORMAT' | 'LEDGER_EMPTY' | 'ANCHOR_MISMATCH';
/** Errors appendEntry throws. */
export type AppendCode = 'CLOCK_BEHIND' | 'LEDGER_FORMAT' | 'LEDGER_FORBIDDEN_CONTENT';
export type ChainCode = VerifyCode | AppendCode;

export class ChainError extends Error {
  constructor(readonly code: AppendCode, message: string, readonly field?: string) {
    super(message);
    this.name = 'ChainError';
  }
}

export interface ChainEntry {
  v: 1;
  seq: number;
  ts: string;
  actor: string;
  event: string;
  /** Present only when the writer supplied it (null is kept: the fleet.init sample entry has `service: null`). */
  service?: string | null;
  data: Record<string, unknown>;
  prev: string;
  hash: string;
}

/** What a caller supplies; seq, prev, hash and v are computed. */
export interface NewEntry {
  ts: string;
  actor: string;
  event: string;
  service?: string | null;
  data: Record<string, unknown>;
}

/** The last verified entry: what appendEntry needs. null means an empty chain. */
export interface ChainHead { seq: number; hash: string; ts?: string }

export interface ChainProblem {
  code: VerifyCode;
  /** The entry's own `seq` field when it could be read, otherwise the 1-based line number. */
  seq: number | null;
  /** 1-based line number in the input, or null for problems about the whole chain. */
  line: number | null;
  detail: string;
}

export interface VerifyOptions {
  /** A sha256 (64 hex) that must be the hash of some entry of the chain. */
  anchor?: string;
  /** Top-level keys besides the standard ones that are allowed (default none; `service` is always allowed). */
  extraKeys?: readonly string[];
}

export interface VerifyResult {
  ok: boolean;
  /** Number of entries that verified (the valid prefix when `ok` is false). */
  entries: number;
  /** Hash of the last verified entry, or null. */
  head: string | null;
  headEntry: ChainHead | null;
  /** The chain problem (at most one: the first) followed by an ANCHOR_MISMATCH when the anchor is not in the verified prefix. */
  problems: ChainProblem[];
  warnings: Array<{ code: 'CLOCK_BEHIND' | 'NON_CANONICAL_LINE'; seq: number; line: number }>;
  /** Hashes of the verified entries in order (entries[i].hash). */
  hashes: string[];
  /** The verified entries. When `ok` is false this is only the valid prefix: do not derive state from a broken chain. */
  parsed: ChainEntry[];
  /** `seq` of entries whose line text differs from canonicalJson(entry) (the hash is still valid; the file was not written by NEXUS). */
  nonCanonical: number[];
  anchor?: { value: string; found: boolean; seq: number | null };
}

const HEX64 = /^[0-9a-f]{64}$/;
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const STANDARD_KEYS = new Set(['v', 'seq', 'ts', 'actor', 'event', 'service', 'data', 'prev', 'hash']);

/** True for an ISO-8601 instant with milliseconds and Z that is a real date, for example 2026-11-28T00:00:00.000Z. */
export function isChainTimestamp(ts: unknown): ts is string {
  if (typeof ts !== 'string' || !TS_RE.test(ts)) return false;
  const t = Date.parse(ts);
  return !Number.isNaN(t) && new Date(t).toISOString() === ts;
}

/** The hash an entry must carry: sha256Hex(canonicalJson(entry without "hash")). */
export function entryHash(entry: Omit<ChainEntry, 'hash'> | ChainEntry): string {
  const { hash: _ignored, ...rest } = entry as ChainEntry;
  void _ignored;
  return sha256Hex(canonicalJson(rest));
}

/** The stored line (with the final "\n") of an entry. */
export function entryLine(entry: ChainEntry): string {
  return canonicalJson(entry) + '\n';
}

/** Splits file text into lines: strips one trailing "\r" per line and the single final newline. Blank lines are kept (verifyChain rejects them). */
export function splitChainText(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
}

export interface ForbiddenContent { field: string; reason: 'FORBIDDEN_KEY' | 'STRING_TOO_LONG' | 'EGRESS' }

const FORBIDDEN_KEY = /token|password|secret|key/i;

/**
 * Content rules for ledger and journal data (SPEC 4.3): no key whose name contains token, password, secret or key (case-insensitive),
 * no string longer than `maxString` (default 300) and nothing the standard egress check refuses. Returns the first violation (a path, never a value) or null.
 */
export function findForbiddenContent(value: unknown, opts: { maxString?: number; egress?: boolean } = {}): ForbiddenContent | null {
  const max = opts.maxString ?? 300;
  const visit = (v: unknown, path: string, depth: number): ForbiddenContent | null => {
    if (depth > 100) return { field: path, reason: 'STRING_TOO_LONG' };
    if (typeof v === 'string') return v.length > max ? { field: path, reason: 'STRING_TOO_LONG' } : null;
    if (v === null || typeof v !== 'object') return null;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const hit = visit(v[i], `${path}[${i}]`, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (FORBIDDEN_KEY.test(k)) return { field: path === '' ? '{key}' : `${path}.{key}`, reason: 'FORBIDDEN_KEY' };
      const hit = visit(x, path === '' ? k : `${path}.${k}`, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  const hit = visit(value, '', 0);
  if (hit) return { ...hit, field: hit.field === '' ? '$' : hit.field };
  if (opts.egress !== false) {
    const e = egressCheck(value, { mode: 'standard' });
    if (!e.ok) return { field: e.field, reason: 'EGRESS' };
  }
  return null;
}

export interface AppendOptions {
  /** Apply findForbiddenContent to actor, event, service and data (default true). */
  checkContent?: boolean;
}

/**
 * Build the next entry. `head` is the last verified entry (null for an empty chain: genesis).
 * Throws ChainError CLOCK_BEHIND when `ts` is earlier than head.ts (equal is allowed), LEDGER_FORMAT for a malformed input
 * (ts not an ISO instant with milliseconds and Z, empty actor or event, data not an object, a value without a canonical form),
 * LEDGER_FORBIDDEN_CONTENT when the content rules fail (the error carries the field path, never the value).
 * Returns the entry and the line to append (canonical JSON + "\n"); the line is at most 64 KiB or LEDGER_FORMAT is thrown.
 */
export function appendEntry(head: ChainHead | null, input: NewEntry, opts: AppendOptions = {}): { entry: ChainEntry; line: string } {
  if (!isChainTimestamp(input.ts)) throw new ChainError('LEDGER_FORMAT', 'ts must be an ISO-8601 instant with milliseconds and Z', 'ts');
  if (typeof input.actor !== 'string' || input.actor === '') throw new ChainError('LEDGER_FORMAT', 'actor must be a non-empty string', 'actor');
  if (typeof input.event !== 'string' || input.event === '') throw new ChainError('LEDGER_FORMAT', 'event must be a non-empty string', 'event');
  if (input.service !== undefined && input.service !== null && typeof input.service !== 'string') throw new ChainError('LEDGER_FORMAT', 'service must be a string or null', 'service');
  if (input.data === null || typeof input.data !== 'object' || Array.isArray(input.data)) throw new ChainError('LEDGER_FORMAT', 'data must be an object', 'data');
  if (head !== null) {
    if (!Number.isInteger(head.seq) || head.seq < 1 || !HEX64.test(head.hash)) throw new ChainError('LEDGER_FORMAT', 'the chain head is not valid', 'head');
    if (head.ts !== undefined && input.ts < head.ts) throw new ChainError('CLOCK_BEHIND', 'ts is earlier than the previous entry', 'ts');
  }
  if (opts.checkContent !== false) {
    const bad = findForbiddenContent({ actor: input.actor, event: input.event, service: input.service ?? null, data: input.data });
    if (bad) throw new ChainError('LEDGER_FORBIDDEN_CONTENT', `forbidden content at ${bad.field} (${bad.reason})`, bad.field);
  }
  const base: Omit<ChainEntry, 'hash'> = {
    v: CHAIN_VERSION,
    seq: head === null ? 1 : head.seq + 1,
    ts: input.ts,
    actor: input.actor,
    event: input.event,
    ...(input.service !== undefined ? { service: input.service } : {}),
    data: input.data,
    prev: head === null ? GENESIS_PREV : head.hash,
  };
  let hash: string;
  let line: string;
  try {
    hash = entryHash(base);
    line = entryLine({ ...base, hash });
  } catch (e) {
    throw new ChainError('LEDGER_FORMAT', e instanceof Error ? e.message : 'the entry has no canonical form');
  }
  if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) throw new ChainError('LEDGER_FORMAT', 'the entry is longer than 64 KiB');
  return { entry: { ...base, hash }, line };
}

function problem(code: VerifyCode, seq: number | null, line: number | null, detail: string): ChainProblem {
  return { code, seq, line, detail };
}

/** Parse and shape-check one line. Returns the entry or a detail string. */
function parseLine(raw: string, extraKeys: ReadonlySet<string>): { entry: ChainEntry } | { error: string } {
  if (Buffer.byteLength(raw, 'utf8') > MAX_LINE_BYTES) return { error: 'line is longer than 64 KiB' };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return { error: 'line is not valid JSON' }; }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'line is not a JSON object' };
  const o = parsed as Record<string, unknown>;
  // the unknown key is not named: a line that does not belong to the chain may carry anything
  for (const k of Object.keys(o)) if (!STANDARD_KEYS.has(k) && !extraKeys.has(k)) return { error: 'unknown field' };
  if (o.v !== CHAIN_VERSION) return { error: 'v must be 1' };
  if (typeof o.seq !== 'number' || !Number.isSafeInteger(o.seq) || o.seq < 1) return { error: 'seq must be a positive integer' };
  if (!isChainTimestamp(o.ts)) return { error: 'ts must be an ISO-8601 instant with milliseconds and Z' };
  if (typeof o.actor !== 'string' || o.actor === '') return { error: 'actor must be a non-empty string' };
  if (typeof o.event !== 'string' || o.event === '') return { error: 'event must be a non-empty string' };
  if ('service' in o && o.service !== null && typeof o.service !== 'string') return { error: 'service must be a string or null' };
  if (o.data === null || typeof o.data !== 'object' || Array.isArray(o.data)) return { error: 'data must be an object' };
  if (typeof o.prev !== 'string' || !HEX64.test(o.prev)) return { error: 'prev must be 64 lower-case hex characters' };
  if (typeof o.hash !== 'string' || !HEX64.test(o.hash)) return { error: 'hash must be 64 lower-case hex characters' };
  return { entry: o as unknown as ChainEntry };
}

/**
 * Verify a chain. `input` is the file text (decoded as UTF-8, so a BOM shows up as U+FEFF) or an array of lines without terminators
 * (a single trailing empty element, the result of text.split("\n"), is tolerated). The first problem stops the walk.
 * Order of checks per line: shape (LEDGER_FORMAT), seq (SEQ_GAP), prev (PREV_MISMATCH), recomputed hash (CHAIN_BROKEN).
 * An empty input is LEDGER_EMPTY. With `anchor`, ANCHOR_MISMATCH is added when no verified entry has that hash.
 * Throws a plain Error for an anchor that is not 64 hex characters (a usage error of the caller).
 */
export function verifyChain(input: string | readonly string[], opts: VerifyOptions = {}): VerifyResult {
  let anchor: string | undefined;
  if (opts.anchor !== undefined) {
    anchor = opts.anchor.trim().toLowerCase();
    if (!HEX64.test(anchor)) throw new Error('anchor must be a sha256: 64 hexadecimal characters');
  }
  const extra = new Set(opts.extraKeys ?? []);
  const result: VerifyResult = { ok: false, entries: 0, head: null, headEntry: null, problems: [], warnings: [], hashes: [], parsed: [], nonCanonical: [] };

  let lines: string[];
  if (typeof input === 'string') {
    if (input.charCodeAt(0) === 0xfeff) {
      result.problems.push(problem('LEDGER_FORMAT', null, 1, 'the file starts with a byte-order mark; remove it (the file must be plain UTF-8)'));
      return finish(result, anchor);
    }
    lines = splitChainText(input);
  } else {
    lines = input.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    if (lines.length > 0 && lines[0]!.charCodeAt(0) === 0xfeff) {
      result.problems.push(problem('LEDGER_FORMAT', null, 1, 'the file starts with a byte-order mark; remove it (the file must be plain UTF-8)'));
      return finish(result, anchor);
    }
  }
  if (lines.length === 0 || (lines.length === 1 && lines[0] === '' && typeof input === 'string')) {
    result.problems.push(problem('LEDGER_EMPTY', null, null, 'the file has no entries'));
    return finish(result, anchor);
  }

  let prevHash = GENESIS_PREV;
  let prevTs: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i]!;
    if (raw === '') { result.problems.push(problem('LEDGER_FORMAT', null, lineNo, 'blank line')); return finish(result, anchor); }
    const parsed = parseLine(raw, extra);
    if ('error' in parsed) { result.problems.push(problem('LEDGER_FORMAT', null, lineNo, parsed.error)); return finish(result, anchor); }
    const e = parsed.entry;
    if (e.seq !== lineNo) {
      result.problems.push(problem('SEQ_GAP', e.seq, lineNo, `expected seq ${lineNo}, found ${e.seq}`));
      return finish(result, anchor);
    }
    if (e.prev !== prevHash) {
      result.problems.push(problem('PREV_MISMATCH', e.seq, lineNo, 'prev is not the hash of the previous entry'));
      return finish(result, anchor);
    }
    let computed: string;
    let canonical: string;
    try {
      computed = entryHash(e);
      canonical = canonicalJson(e);
    } catch {
      result.problems.push(problem('LEDGER_FORMAT', e.seq, lineNo, 'the entry has no canonical form'));
      return finish(result, anchor);
    }
    if (computed !== e.hash) {
      result.problems.push(problem('CHAIN_BROKEN', e.seq, lineNo, 'the stored hash does not match the entry content'));
      return finish(result, anchor);
    }
    if (canonical !== raw) {
      result.nonCanonical.push(e.seq);
      result.warnings.push({ code: 'NON_CANONICAL_LINE', seq: e.seq, line: lineNo });
    }
    if (prevTs !== null && e.ts < prevTs) result.warnings.push({ code: 'CLOCK_BEHIND', seq: e.seq, line: lineNo });
    result.parsed.push(e);
    result.hashes.push(e.hash);
    result.entries++;
    result.head = e.hash;
    result.headEntry = { seq: e.seq, hash: e.hash, ts: e.ts };
    prevHash = e.hash;
    prevTs = e.ts;
  }
  return finish(result, anchor);
}

function finish(result: VerifyResult, anchor: string | undefined): VerifyResult {
  if (anchor !== undefined) {
    const idx = result.hashes.indexOf(anchor);
    result.anchor = { value: anchor, found: idx >= 0, seq: idx >= 0 ? idx + 1 : null };
    if (idx < 0) result.problems.push(problem('ANCHOR_MISMATCH', null, null, 'the anchor is not the hash of any verified entry (the chain may have been truncated or replaced)'));
  }
  result.ok = result.problems.length === 0;
  return result;
}
