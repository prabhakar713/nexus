import { describe, it, expect } from 'vitest';
import { canonicalJson, canonicalSha256, sha256Hex, CanonicalError } from '../src/core/canonical.js';

// T40 (F4-A02): canonical JSON and sha256.
describe('canonicalJson', () => {
  it('sorts keys by UTF-16 code unit at every level, with no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null }, B: true })).toBe('{"B":true,"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}');
  });
  it('uppercase sorts before lowercase and a surrogate pair sorts by its first code unit (not by code point)', () => {
    expect(canonicalJson({ a: 1, B: 2, '\uffff': 3, '\u{1F600}': 4 })).toBe('{"B":2,"a":1,"\u{1F600}":4,"\uffff":3}');
    // U+1F600 is the code units D83D DE00, which sort BEFORE U+FFFF
  });
  it('escapes strings exactly as JSON.stringify does', () => {
    const s = 'q"b\\n\n\t\u0001\u2028é\u{1F600}';
    expect(canonicalJson({ s })).toBe(`{"s":${JSON.stringify(s)}}`);
    expect(canonicalJson('\u0001')).toBe('"\\u0001"');
  });
  it('keeps array order and accepts null, booleans, integers and finite floats', () => {
    expect(canonicalJson([3, 1, 2, 0.5, -1, 1e21, true, false, null])).toBe('[3,1,2,0.5,-1,1e+21,true,false,null]');
    expect(canonicalJson(-0)).toBe('0');
  });
  it('accepts null-prototype objects', () => {
    const o = Object.create(null) as Record<string, unknown>;
    o.b = 1; o.a = 2;
    expect(canonicalJson(o)).toBe('{"a":2,"b":1}');
  });
  it('is independent of insertion order', () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });

  const rejected: Array<[string, unknown, RegExp]> = [
    ['undefined', undefined, /undefined is not allowed at \$$/],
    ['undefined as a property', { a: { b: undefined } }, /undefined is not allowed at \$\.a\.b/],
    ['undefined in an array', [1, undefined], /at \$\[1\]/],
    ['an array hole', [1, , 3], /hole is not allowed at \$\[1\]/], // eslint-disable-line no-sparse-arrays
    ['NaN', { n: NaN }, /non-finite number is not allowed at \$\.n/],
    ['Infinity', [Infinity], /non-finite/],
    ['-Infinity', -Infinity, /non-finite/],
    ['bigint', { n: 1n }, /bigint/],
    ['function', { f: () => 1 }, /function/],
    ['symbol', { s: Symbol('x') }, /symbol/],
    ['a Date', { d: new Date(0) }, /only plain objects/],
    ['a Map', new Map(), /only plain objects/],
    ['a Buffer', Buffer.from('x'), /only plain objects/],
    ['a class instance', new (class X { a = 1; })(), /only plain objects/],
  ];
  for (const [name, value, re] of rejected) {
    it(`rejects ${name}`, () => {
      expect(() => canonicalJson(value)).toThrow(CanonicalError);
      expect(() => canonicalJson(value)).toThrow(re);
    });
  }
  it('rejects a circular reference and absurd nesting', () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => canonicalJson(a)).toThrow(/circular/);
    let deep: unknown = 1;
    for (let i = 0; i < 300; i++) deep = [deep];
    expect(() => canonicalJson(deep)).toThrow(/too deep/);
  });
  it('the same object twice (not a cycle) is fine', () => {
    const shared = { k: 1 };
    expect(canonicalJson({ a: shared, b: shared })).toBe('{"a":{"k":1},"b":{"k":1}}');
  });
  it('an error names the path and never the value', () => {
    try { canonicalJson({ 'weird key': { v: [undefined] } }); throw new Error('no throw'); } catch (e) {
      expect(e).toBeInstanceOf(CanonicalError);
      expect((e as CanonicalError).path).toBe('$["weird key"].v[0]');
    }
    try { canonicalJson({ token: NaN }); } catch (e) { expect((e as Error).message).not.toMatch(/NaN$/); }
  });
});

describe('sha256Hex', () => {
  it('matches known vectors (strings are hashed as UTF-8)', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('\u00e9')).toBe(sha256Hex(Buffer.from([0xc3, 0xa9])));
  });
  it('accepts a Buffer and a Uint8Array', () => {
    expect(sha256Hex(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(new Uint8Array([97, 98, 99]))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('canonicalSha256 is the hash of the canonical text', () => {
    expect(canonicalSha256({ b: 1, a: 2 })).toBe(sha256Hex('{"a":2,"b":1}'));
  });
});
