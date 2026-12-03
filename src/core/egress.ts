/**
 * Egress filter (T40, SPEC phase 3 sections 0.5 SL-8 and 0.6). Run on every output immediately before it is written to stdout or a file.
 * A hit means: write nothing, print `nexus: refusing to write output (possible secret in <field>)`, exit 2. The matched value is never returned.
 *
 * This module (and safe-out.ts) may read process.env (NEXUS_CANARIES); that is allowed because they live outside src/recipes and src/detect.
 *
 * Modes
 *  - strict   (inventory): all patterns, including the two run-length rules.
 *  - standard (baseline, compare, leap, fleet, memory, selftest): everything except the run-length rules, because those commands print sha256 hex.
 *
 * Known false positive (SPEC risk R-23): in strict mode a literal path of 40 or more characters made only of letters, digits, `+` and `/`
 * (for example a very deep REST path without a parameter, dash, dot or colon) looks like base64 and is refused. Refusal is the safe direction.
 */
export type EgressMode = 'strict' | 'standard';

export type EgressCode =
  | 'CANARY'
  | 'PRIVATE_KEY'
  | 'AWS_ACCESS_KEY'
  | 'JWT'
  | 'BEARER_TOKEN'
  | 'URL_CREDENTIALS'
  | 'LONG_HEX_RUN'
  | 'LONG_BASE64_RUN'
  | 'TOO_DEEP';

export type EgressResult = { ok: true } | { ok: false; field: string; code: EgressCode };

export interface EgressOptions {
  mode: EgressMode;
  /** Extra canary strings (literal, case-sensitive) in addition to the built-in pattern and NEXUS_CANARIES. */
  canaries?: readonly string[];
  /** Environment to read NEXUS_CANARIES from (default process.env). Tests pass their own. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** The seeded fake secrets of the Phase 3 fixtures (fixtures/phase3/README.md). The built-in canary regex matches all three. */
export const BUILTIN_CANARY = /FAKE_(?:SECRET|TOKEN|ENV_VALUE)_DO_NOT_(?:LEAK|READ)/;

interface Pattern { code: EgressCode; re: RegExp; strictOnly: boolean }

const PATTERNS: readonly Pattern[] = [
  { code: 'PRIVATE_KEY', re: /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)/, strictOnly: false },
  { code: 'AWS_ACCESS_KEY', re: /\bAKIA[0-9A-Z]{16}\b/, strictOnly: false },
  { code: 'JWT', re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ/, strictOnly: false },
  { code: 'BEARER_TOKEN', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/, strictOnly: false },
  { code: 'BEARER_TOKEN', re: /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|npm_[A-Za-z0-9]{8,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})\b/, strictOnly: false },
  { code: 'BEARER_TOKEN', re: /AccountKey=[^;\s"']+/i, strictOnly: false },
  { code: 'URL_CREDENTIALS', re: /:\/\/[^/\s:@]+:[^/\s@]+@/, strictOnly: false },
  { code: 'LONG_HEX_RUN', re: /[0-9a-fA-F]{32,}/, strictOnly: true },
  { code: 'LONG_BASE64_RUN', re: /[A-Za-z0-9+/]{40,}/, strictOnly: true },
];

/** The configured canaries: NEXUS_CANARIES (comma-separated, blanks ignored) plus opts.canaries. Literal strings, case-sensitive. */
export function configuredCanaries(opts: Pick<EgressOptions, 'canaries' | 'env'> = {}): string[] {
  const env = opts.env ?? process.env;
  const fromEnv = (env.NEXUS_CANARIES ?? '').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  const extra = (opts.canaries ?? []).filter((s) => s.length > 0);
  return [...new Set([...fromEnv, ...extra])];
}

/** True when the text contains the built-in canary or a configured canary. Used by the SL-4 secret-like test and the label validators. */
export function containsCanary(text: string, opts: Pick<EgressOptions, 'canaries' | 'env'> = {}): boolean {
  return BUILTIN_CANARY.test(text) || configuredCanaries(opts).some((c) => text.includes(c));
}

/** The first matching code for a text, or null. */
function matchText(text: string, strict: boolean, canaries: readonly string[]): EgressCode | null {
  if (BUILTIN_CANARY.test(text) || canaries.some((c) => text.includes(c))) return 'CANARY';
  for (const p of PATTERNS) {
    if (p.strictOnly && !strict) continue;
    if (p.re.test(text)) return p.code;
  }
  return null;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function childPath(parent: string, key: string): string {
  if (parent === '$') return IDENT.test(key) ? key : `[${JSON.stringify(key)}]`;
  return IDENT.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;
}

/** A key that is itself a hit is never printed: it is reported as `{key}` under its parent. */
function keyHitPath(parent: string): string {
  return parent === '$' ? '{key}' : `${parent}.{key}`;
}

function walk(value: unknown, path: string, strict: boolean, canaries: readonly string[], depth: number): { field: string; code: EgressCode } | null {
  if (typeof value === 'string') {
    const code = matchText(value, strict, canaries);
    return code ? { field: path, code } : null;
  }
  if (value === null || typeof value !== 'object') return null; // numbers and booleans cannot carry a secret pattern
  if (depth > 200) return { field: path, code: 'TOO_DEEP' }; // absurd nesting: refuse rather than recurse
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = walk(value[i], `${path === '$' ? '' : path}[${i}]`, strict, canaries, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const keyCode = matchText(k, strict, canaries);
    if (keyCode) return { field: keyHitPath(path), code: keyCode };
    const hit = walk(v, childPath(path, k), strict, canaries, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function locateInText(text: string, strict: boolean, canaries: readonly string[]): { field: string; code: EgressCode } | null {
  // A JSON document: walk it so the field is a JSON path.
  try {
    const parsed: unknown = JSON.parse(text);
    const hit = walk(parsed, '$', strict, canaries, 0);
    if (hit) return hit;
  } catch {
    // not one JSON document: jsonl, csv or plain text, handled below
  }
  const whole = matchText(text, strict, canaries);
  if (!whole) return null;
  // JSON Lines: report the line number (1-based). CSV and text: the field is the line too.
  const lines = text.split('\n');
  if (lines.length > 1) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.replace(/\r$/, '');
      if (line === '') continue;
      try {
        const hit = walk(JSON.parse(line), '$', strict, canaries, 0);
        if (hit) return { field: `line ${i + 1}${hit.field === '$' ? '' : ' ' + hit.field}`, code: hit.code };
      } catch {
        const code = matchText(line, strict, canaries);
        if (code) return { field: `line ${i + 1}`, code };
      }
    }
  }
  return { field: '$', code: whole };
}

/**
 * Check an output before it is written.
 * `output` is either the object about to be serialised (preferred: the field is a JSON path such as `items[3].attrs.path`, keys included)
 * or the serialised text (a JSON document is parsed to find the path; jsonl and csv report `line N`).
 * As a last net the JSON serialisation of an object is checked as a whole (field `$`). The value is never returned.
 */
export function egressCheck(output: unknown, opts: EgressOptions): EgressResult {
  const strict = opts.mode === 'strict';
  const canaries = configuredCanaries(opts);
  if (typeof output === 'string') {
    const hit = locateInText(output, strict, canaries);
    return hit ? { ok: false, ...hit } : { ok: true };
  }
  const hit = walk(output, '$', strict, canaries, 0);
  if (hit) return { ok: false, ...hit };
  let text: string | undefined;
  try { text = JSON.stringify(output); } catch { text = undefined; }
  if (text !== undefined) {
    const code = matchText(text, strict, canaries);
    if (code) return { ok: false, field: '$', code };
  }
  return { ok: true };
}

/** The refusal line (without the `nexus: ` prefix) for a failed check. Contains the field path, never the value. */
export function egressRefusal(result: Extract<EgressResult, { ok: false }>): string {
  return `refusing to write output (possible secret in ${result.field})`;
}

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

/**
 * Replace secret-shaped spans with `[redacted]` (SEC-002). Commands still print file and line.
 * A 13–19 digit run is removed only when it passes the Luhn check and starts like a payment card, so a hash or a timestamp stays.
 * Configured canaries (`NEXUS_CANARIES`) are removed as whole strings.
 */
export function redactSecrets(text: string): string {
  let out = text;
  for (const c of configuredCanaries()) {
    if (c.length > 0) out = out.split(c).join('[redacted]');
  }
  out = out
    .replace(BUILTIN_CANARY, '[redacted]')
    .replace(/\bnpm_[A-Za-z0-9]{8,}\b/g, '[redacted]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{8,}\b/g, '[redacted]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{8,}\b/g, '[redacted]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, '[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/:\/\/[^/\s:@]+:[^/\s@]+@/g, '://[redacted]@')
    .replace(/AccountKey=[^;\s"']+/gi, 'AccountKey=[redacted]')
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[redacted]')
    .replace(/\b(password|secret|token|apiKey|api_key)\s*[:=]\s*["'][^"'\r\n]{4,}["']/gi, '$1=[redacted]')
    .replace(/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/g, '[redacted]');
  out = out.replace(/\b\d{13,19}\b/g, (m) => (/^[3-6]/.test(m) && luhn(m) ? '[redacted]' : m));
  return out;
}
