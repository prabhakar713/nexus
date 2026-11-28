import { describe, it, expect } from 'vitest';
import { JsonLocateError, lineOfJsonPath, locateJsonKeys, locateJsonPaths } from '../src/core/json-locate.js';
import { readFixture, toCrlf, withBom } from './phase3-helpers.js';

// T40: key paths with 1-based line numbers (package.json findings).
const PKG = `{
  "name": "x",
  "main": "src/index.js",
  "scripts": {
    "start": "node server.js",
    "test": "vitest"
  },
  "exports": {
    ".": "./src/index.js",
    "./math": "./src/math.js"
  },
  "bin": { "tool": "bin/tool.js" }
}
`;

describe('locateJsonKeys', () => {
  it('maps top-level and nested keys to their line', () => {
    const m = locateJsonKeys(PKG);
    expect(m.get('name')).toBe(2);
    expect(m.get('main')).toBe(3);
    expect(m.get('scripts')).toBe(4);
    expect(m.get('scripts.start')).toBe(5);
    expect(m.get('scripts.test')).toBe(6);
    expect(m.get('exports')).toBe(8);
    expect(m.get('bin.tool')).toBe(12);
    expect(m.has('start')).toBe(false);
  });
  it('a key keeps its own dot: the exports key "./math" is the path `exports../math`; lineOfJsonPath has no ambiguity', () => {
    const m = locateJsonKeys(PKG);
    expect(m.get('exports..')).toBe(9);
    expect(m.get('exports../math')).toBe(10);
    expect(lineOfJsonPath(PKG, 'exports', './math')).toBe(10);
    expect(lineOfJsonPath(PKG, 'exports', '.')).toBe(9);
    expect(lineOfJsonPath(PKG, 'exports', 'nope')).toBeUndefined();
  });
  it('the fixture lib-package/package.json: exports keys on lines 6 and 7 (the EXPECTED.md lines)', () => {
    const text = readFixture('lib-package', 'package.json');
    expect(lineOfJsonPath(text, 'main')).toBe(4);
    expect(lineOfJsonPath(text, 'exports', '.')).toBe(6);
    expect(lineOfJsonPath(text, 'exports', './math')).toBe(7);
  });
  it('a key named "main" inside a nested string value is not a key', () => {
    const text = '{\n  "description": "has \\"main\\": \\"x\\" and {braces} and [brackets]",\n  "scripts": { "start": "node -e \\"{\\\\\\"main\\\\\\": 1}\\"" },\n  "main": "a.js"\n}\n';
    const m = locateJsonKeys(text);
    expect([...m.keys()]).toEqual(['description', 'scripts', 'scripts.start', 'main']);
    expect(m.get('main')).toBe(4);
  });
  it('strings with braces, brackets, colons, commas and escaped quotes and backslashes do not confuse the scanner', () => {
    const text = '{\n"a": "}{,:[]\\"\\\\",\n"b": "\\\\",\n"c": { "d": "\\u0022quoted\\u0022" }\n}';
    const m = locateJsonKeys(text);
    expect(m.get('a')).toBe(2);
    expect(m.get('b')).toBe(3);
    expect(m.get('c.d')).toBe(4);
    expect(m.size).toBe(4);
  });
  it('an escaped key is decoded ("m\\u0061in" is main; "a\\"b" is a"b)', () => {
    const m = locateJsonKeys('{\n"m\\u0061in": 1,\n"a\\"b": 2\n}');
    expect(m.get('main')).toBe(2);
    expect(m.get('a"b')).toBe(3);
  });
  it('arrays: elements contribute their index and the line they start on', () => {
    const text = '{\n"workspaces": [\n"a",\n"b"\n],\n"list": [{ "k": 1 },\n{ "k": 2 }]\n}';
    const m = locateJsonKeys(text);
    expect(m.get('workspaces')).toBe(2);
    expect(m.get('workspaces.0')).toBe(3);
    expect(m.get('workspaces.1')).toBe(4);
    expect(m.get('list.0.k')).toBe(6);
    expect(m.get('list.1.k')).toBe(7);
  });
  it('CRLF text gives the same lines as LF; a BOM is skipped; a lone CR is not a line break', () => {
    const lf = locateJsonKeys(PKG);
    expect([...locateJsonKeys(toCrlf(PKG))]).toEqual([...lf]);
    expect([...locateJsonKeys(withBom(PKG))]).toEqual([...lf]);
    expect([...locateJsonKeys(withBom(toCrlf(PKG)))]).toEqual([...lf]);
    expect(locateJsonKeys('{"a":1,\r"b":2}').get('b')).toBe(1);
  });
  it('minified JSON: everything is on line 1', () => {
    expect([...locateJsonKeys('{"a":{"b":[1,2,{"c":null}]},"d":true}')]).toEqual([['a', 1], ['a.b', 1], ['a.b.0', 1], ['a.b.1', 1], ['a.b.2', 1], ['a.b.2.c', 1], ['d', 1]]);
  });
  it('a duplicate key: the last occurrence wins (as in JSON.parse); locateJsonPaths keeps both in document order', () => {
    const text = '{\n"a": 1,\n"a": 2\n}';
    expect(locateJsonKeys(text).get('a')).toBe(3);
    expect(locateJsonPaths(text).map((k) => k.line)).toEqual([2, 3]);
  });
  it('locateJsonPaths reports segments and the value type', () => {
    const r = locateJsonPaths('{"a":{"b":[1]},"c":"s","d":1.5e3,"e":true,"f":null}');
    expect(r.map((k) => [k.segments.join('/'), k.valueType])).toEqual([['a', 'object'], ['a/b', 'array'], ['a/b/0', 'number'], ['c', 'string'], ['d', 'number'], ['e', 'boolean'], ['f', 'null']]);
  });
  it('empty containers, a scalar root and whitespace-only separators', () => {
    expect(locateJsonKeys('{}').size).toBe(0);
    expect(locateJsonKeys('[]').size).toBe(0);
    expect(locateJsonKeys('"x"').size).toBe(0);
    expect(locateJsonKeys('{ "a" \n : \n 1 }').get('a')).toBe(1);
  });
  it('agrees with JSON.parse on every key path of a real package.json fixture', () => {
    const text = readFixture('express-service', 'package.json');
    const m = locateJsonKeys(text);
    const walk = (v: unknown, p: string[]): string[] => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [[...p, k].join('.'), ...walk(x, [...p, k])]) : []);
    expect([...m.keys()].sort()).toEqual(walk(JSON.parse(text), []).sort());
  });

  const bad: Array<[string, string]> = [
    ['a comment', '{ // c\n"a": 1 }'], ['a trailing comma', '{"a":1,}'], ['single quotes', "{'a':1}"], ['an unquoted key', '{a:1}'],
    ['trailing text', '{"a":1} x'], ['an unterminated string', '{"a":"x'], ['a bad escape', '{"a":"\\q"}'], ['a bad unicode escape', '{"a":"\\u12"}'],
    ['a raw newline in a string', '{"a":"x\ny"}'], ['a missing colon', '{"a" 1}'], ['empty text', ''], ['a bare word', '{"a":nope}'], ['a leading zero', '{"a":01}'],
  ];
  for (const [name, text] of bad) {
    it(`throws JsonLocateError for ${name}`, () => {
      expect(() => locateJsonKeys(text)).toThrow(JsonLocateError);
    });
  }
  it('the error carries the line and no text of the input', () => {
    try { locateJsonKeys('{\n"a": 1,\n"b": @\n}'); throw new Error('no throw'); } catch (e) {
      expect((e as JsonLocateError).line).toBe(3);
      expect((e as Error).message).toBe('unexpected character (line 3)');
    }
  });
  it('rejects absurd nesting without a stack overflow', () => {
    expect(() => locateJsonKeys('['.repeat(5000) + ']'.repeat(5000))).toThrow(JsonLocateError);
  });
});
