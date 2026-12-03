import { appendFileSync, constants, accessSync, existsSync, lstatSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import { canonicalJson, sha256Hex } from './canonical.js';
import { GENESIS_PREV, MAX_LINE_BYTES } from './hashchain.js';
import { redactSecrets } from './egress.js';
import { withExclusiveLock } from './file-lock.js';

export interface AuditSummary {
  filesScanned?: number;
  findingsBySeverity?: Record<string, number>;
  edits?: number;
}

export interface AuditRecord {
  seq?: number;
  prev?: string;
  hash?: string;
  ts: string;
  user: string;
  command: string;
  args: string[];
  cwd: string;
  nodeVersion: string;
  exitCode: number;
  durationMs: number;
  summary: AuditSummary;
}

const SENSITIVE = /token|password|secret|key|auth|pwd|credential|passphrase|bearer/i;
const POSITIONAL = /npm_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|AKIA[0-9A-Z]{16}/;

/** Replace values of flags whose name contains token, password, secret or key. */
export function redactArgs(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = a.match(/^--([^=]+)(?:=([\s\S]*))?$/);
    if (m && SENSITIVE.test(m[1])) {
      if (m[2] !== undefined) out.push(`--${m[1]}=[redacted]`);
      else {
        out.push(a);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) { out.push('[redacted]'); i++; }
      }
    } else out.push(POSITIONAL.test(a) ? '[redacted]' : a);
  }
  return out;
}

export function assertAuditWritable(file: string): void {
  const abs = path.resolve(file);
  const dir = path.dirname(abs);
  try {
    accessSync(dir, constants.W_OK);
  } catch {
    throw new Error(`audit log is not writable: ${file}`);
  }
}

export function buildAuditRecord(input: {
  command: string;
  args: string[];
  exitCode: number;
  durationMs: number;
  summary: AuditSummary;
  cwd?: string;
}): AuditRecord {
  return {
    ts: new Date().toISOString(),
    user: userInfo().username,
    command: input.command,
    args: redactArgs(input.args),
    cwd: input.cwd ?? process.cwd(),
    nodeVersion: process.version,
    exitCode: input.exitCode,
    durationMs: input.durationMs,
    summary: {
      ...(input.summary.filesScanned !== undefined ? { filesScanned: input.summary.filesScanned } : {}),
      ...(input.summary.findingsBySeverity ? { findingsBySeverity: input.summary.findingsBySeverity } : {}),
      ...(input.summary.edits !== undefined ? { edits: input.summary.edits } : {}),
    },
  };
}

export function appendAudit(file: string, record: AuditRecord): void {
  withExclusiveLock(`${file}.lock`, () => {
    appendFileSync(file, redactSecrets(JSON.stringify(record)) + '\n', 'utf8');
  });
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Append a tamper-evident hash-chained AuditRecord (`seq`, `prev`, `hash`). */
export function appendChainedAudit(file: string, record: AuditRecord): AuditRecord {
  return withExclusiveLock(`${file}.lock`, () => appendChainedAuditUnlocked(file, record));
}

function appendChainedAuditUnlocked(file: string, record: AuditRecord): AuditRecord {
  let seq = 1;
  let prev = GENESIS_PREV;
  if (existsSync(file)) {
    const st = lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`audit log is not a regular file: ${file}`);
    }
    const raw = readFileSync(file, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
    if (lines.length > 0) {
      let last: Record<string, unknown>;
      try {
        last = JSON.parse(lines[lines.length - 1]) as Record<string, unknown>;
      } catch {
        throw new Error('audit log tail is corrupted (not valid JSON)');
      }
      if (typeof last.seq !== 'number' || typeof last.hash !== 'string' || !HEX64.test(last.hash)) {
        throw new Error('audit log tail is missing valid chain fields (seq/hash)');
      }
      seq = last.seq + 1;
      prev = last.hash;
    }
  }
  const safeBase = JSON.parse(redactSecrets(JSON.stringify(record))) as Record<string, unknown>;
  delete safeBase.hash;
  const payload = { ...safeBase, seq, prev };
  const hash = sha256Hex(canonicalJson(payload));
  const full = { ...payload, hash } as unknown as AuditRecord;
  appendFileSync(file, canonicalJson(full) + '\n', 'utf8');
  return full;
}

export interface AuditVerifyResult {
  ok: boolean;
  entries: number;
  head: { seq: number; hash: string } | null;
  problems: Array<{ line: number; seq: number | null; code: string; detail: string }>;
}

/** Verify an audit log's hash chain (`seq`, `prev`, recomputed SHA-256 `hash`, and optional `--anchor`). */
export function verifyAuditLog(file: string, opts: { anchor?: string } = {}): AuditVerifyResult {
  let anchor: string | undefined;
  if (opts.anchor !== undefined) {
    anchor = opts.anchor.trim().toLowerCase();
    if (!HEX64.test(anchor)) {
      throw new Error('anchor must be a sha256: 64 hexadecimal characters');
    }
  }
  const abs = path.resolve(file);
  if (!existsSync(abs) || lstatSync(abs).isSymbolicLink() || !lstatSync(abs).isFile()) {
    return { ok: false, entries: 0, head: null, problems: [{ line: 0, seq: null, code: 'AUDIT_MISSING', detail: 'audit log file does not exist or is not a regular file' }] };
  }
  const text = readFileSync(abs, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) {
    return { ok: false, entries: 0, head: null, problems: [{ line: 1, seq: null, code: 'AUDIT_FORMAT', detail: 'audit log starts with a UTF-8 BOM' }] };
  }
  const lines = text.replace(/\n$/, '').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (text.trim().length === 0) {
    return { ok: false, entries: 0, head: null, problems: [{ line: 1, seq: null, code: 'AUDIT_EMPTY', detail: 'audit log has no entries' }] };
  }

  let expectedPrev = GENESIS_PREV;
  let head: { seq: number; hash: string } | null = null;
  const seenHashes = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    if (raw.length === 0) {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: null, code: 'AUDIT_FORMAT', detail: 'blank line inside audit log' }] };
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_LINE_BYTES) {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: null, code: 'AUDIT_FORMAT', detail: 'line exceeds 64 KiB' }] };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: null, code: 'AUDIT_FORMAT', detail: 'line is not valid JSON' }] };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: null, code: 'AUDIT_FORMAT', detail: 'line is not a JSON object' }] };
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.seq !== 'number' || !Number.isSafeInteger(obj.seq) || obj.seq !== lineNum) {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: typeof obj.seq === 'number' ? obj.seq : null, code: 'SEQ_GAP', detail: `expected seq ${lineNum}` }] };
    }
    if (typeof obj.prev !== 'string' || obj.prev !== expectedPrev) {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: obj.seq, code: 'PREV_MISMATCH', detail: 'prev hash does not match previous entry' }] };
    }
    if (typeof obj.hash !== 'string' || !HEX64.test(obj.hash)) {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: obj.seq, code: 'AUDIT_FORMAT', detail: 'missing or malformed hash' }] };
    }
    const { hash, ...rest } = obj;
    const recomputed = sha256Hex(canonicalJson(rest));
    if (recomputed !== hash) {
      return { ok: false, entries: i, head, problems: [{ line: lineNum, seq: obj.seq, code: 'CHAIN_BROKEN', detail: 'recomputed SHA-256 hash does not match entry hash' }] };
    }
    expectedPrev = hash;
    head = { seq: obj.seq, hash };
    seenHashes.add(hash);
  }

  if (anchor && !seenHashes.has(anchor)) {
    return { ok: false, entries: lines.length, head, problems: [{ line: lines.length, seq: head?.seq ?? null, code: 'ANCHOR_MISMATCH', detail: 'anchor hash not present in verified chain' }] };
  }
  return { ok: true, entries: lines.length, head, problems: [] };
}
