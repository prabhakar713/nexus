/**
 * Line numbers of JSON keys (T40, SPEC phase 3 section 0.3), for package.json findings that must say "file:line" (main, scripts.start, exports).
 * A small recursive scanner that understands strings and escapes (a key named "main" inside a string value is never a key), nested objects and arrays,
 * a leading byte-order mark, and CRLF (lines are counted by "\n"). It validates as it goes and throws JsonLocateError for text that is not strict JSON
 * (comments, trailing commas, single quotes, trailing text, nesting deeper than 200), so callers that already parsed the file with JSON.parse never see it.
 *
 * Key paths: the keys from the root, joined with "." ; an array element contributes its index. Examples: `main`, `scripts.start`, `workspaces.0`,
 * and for the package.json exports key "./math" the path is `exports../math` (the key keeps its own dot: "exports" + "." + "./math").
 * Because a key may itself contain "." the Map is a convenience; use locateJsonPaths() for unambiguous segment arrays.
 * When a key appears twice in one object the LAST occurrence wins, as in JSON.parse.
 */
export class JsonLocateError extends Error {
  constructor(message: string, readonly line: number) {
    super(`${message} (line ${line})`);
    this.name = 'JsonLocateError';
  }
}

export interface LocatedKey {
  /** The keys from the root; array elements appear as their index in decimal. */
  segments: string[];
  /** 1-based line where the key (or array element) starts. */
  line: number;
  /** The kind of the value: object, array, string, number, boolean or null. */
  valueType: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';
}

const MAX_DEPTH = 200;

class Scanner {
  pos = 0;
  line = 1;
  readonly out: LocatedKey[] = [];
  constructor(readonly text: string) {
    if (text.charCodeAt(0) === 0xfeff) this.pos = 1;
  }

  fail(msg: string): never { throw new JsonLocateError(msg, this.line); }

  ws(): void {
    for (;;) {
      const c = this.text.charCodeAt(this.pos);
      if (c === 0x0a) { this.line++; this.pos++; } else if (c === 0x20 || c === 0x09 || c === 0x0d) this.pos++; else return;
    }
  }

  expect(ch: string): void {
    if (this.text[this.pos] !== ch) this.fail(`expected "${ch}"`);
    this.pos++;
  }

  /** Reads a string token starting at the opening quote; returns its decoded value. */
  string(): string {
    const start = this.pos;
    if (this.text[this.pos] !== '"') this.fail('expected a string');
    this.pos++;
    for (;;) {
      const c = this.text.charCodeAt(this.pos);
      if (Number.isNaN(c)) this.fail('unterminated string');
      if (c === 0x22) { this.pos++; break; }
      if (c === 0x5c) {
        const n = this.text[this.pos + 1];
        if (n === undefined) this.fail('unterminated string');
        if (n === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(this.text.slice(this.pos + 2, this.pos + 6))) this.fail('bad unicode escape');
          this.pos += 6;
        } else if ('"\\/bfnrt'.includes(n)) this.pos += 2;
        else this.fail('bad escape');
        continue;
      }
      if (c < 0x20) this.fail('control character in string');
      this.pos++;
    }
    return JSON.parse(this.text.slice(start, this.pos)) as string;
  }

  value(segments: string[], depth: number): LocatedKey['valueType'] {
    if (depth > MAX_DEPTH) this.fail('nesting is too deep');
    this.ws();
    const c = this.text[this.pos];
    if (c === '{') return this.object(segments, depth);
    if (c === '[') return this.array(segments, depth);
    if (c === '"') { this.string(); return 'string'; }
    const rest = this.text.slice(this.pos, this.pos + 6);
    for (const [lit, type] of [['true', 'boolean'], ['false', 'boolean'], ['null', 'null']] as const) {
      if (rest.startsWith(lit)) { this.pos += lit.length; return type; }
    }
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.text.slice(this.pos, this.pos + 400));
    if (m) { this.pos += m[0].length; return 'number'; }
    return this.fail('unexpected character');
  }

  object(segments: string[], depth: number): 'object' {
    this.expect('{');
    this.ws();
    if (this.text[this.pos] === '}') { this.pos++; return 'object'; }
    for (;;) {
      this.ws();
      const line = this.line;
      const key = this.string();
      this.ws();
      this.expect(':');
      const seg = [...segments, key];
      const slot = this.out.length;
      this.out.push({ segments: seg, line, valueType: 'null' });
      this.out[slot]!.valueType = this.value(seg, depth + 1);
      this.ws();
      const c = this.text[this.pos];
      if (c === ',') { this.pos++; continue; }
      if (c === '}') { this.pos++; return 'object'; }
      this.fail('expected "," or "}"');
    }
  }

  array(segments: string[], depth: number): 'array' {
    this.expect('[');
    this.ws();
    if (this.text[this.pos] === ']') { this.pos++; return 'array'; }
    for (let i = 0; ; i++) {
      this.ws();
      const line = this.line;
      const seg = [...segments, String(i)];
      const slot = this.out.length;
      this.out.push({ segments: seg, line, valueType: 'null' });
      this.out[slot]!.valueType = this.value(seg, depth + 1);
      this.ws();
      const c = this.text[this.pos];
      if (c === ',') { this.pos++; continue; }
      if (c === ']') { this.pos++; return 'array'; }
      this.fail('expected "," or "]"');
    }
  }
}

/** Every object key and array element of a JSON document with its 1-based line, in document order (duplicates included). */
export function locateJsonPaths(text: string): LocatedKey[] {
  const s = new Scanner(text);
  s.value([], 0);
  s.ws();
  if (s.pos < text.length) s.fail('unexpected text after the JSON value');
  return s.out;
}

/** Key path (segments joined with ".") to the 1-based line where the key starts. See the module comment for the path rules. */
export function locateJsonKeys(text: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const k of locateJsonPaths(text)) map.set(k.segments.join('.'), k.line);
  return map;
}

/** Line of a key path given as segments (no dot ambiguity), or undefined. */
export function lineOfJsonPath(text: string, ...segments: string[]): number | undefined {
  let found: number | undefined;
  for (const k of locateJsonPaths(text)) {
    if (k.segments.length === segments.length && k.segments.every((s, i) => s === segments[i])) found = k.line;
  }
  return found;
}
