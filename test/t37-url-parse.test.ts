import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { provableProperties } from '../src/recipes/suggest/url-parse-whatwg.js';
import { URL_LITERALS } from './t37-url-corpus.js';

/**
 * T37 evidence by execution for nexus.suggest.url-parse-whatwg: for every literal in the corpus and every property the analyser calls provable,
 * the legacy url.parse value equals the WHATWG URL value on THIS Node. (The same corpus was also run on Node 14, 16 and 24 by hand: see HANDOFF.)
 * And the properties the analyser refuses really do differ on some input, so the refusals are not theatre.
 */
const legacy = createRequire(import.meta.url)('node:url') as { parse(u: string): Record<string, unknown> };
const quiet = <T>(fn: () => T): T => { const prev = process.noDeprecation; process.noDeprecation = true; try { return fn(); } finally { process.noDeprecation = prev; } };

describe('url.parse and new URL agree on every property the analyser allows', () => {
  for (const lit of URL_LITERALS) {
    it(lit, () => {
      const prov = provableProperties(lit);
      if (!prov) return; // not provable: no claim is made
      const old = quiet(() => legacy.parse(lit));
      const now = new URL(lit);
      for (const prop of prov.props) expect(String(now[prop as 'hostname']), `${prop} of ${lit}`).toBe(String(old[prop]));
    });
  }
  it('the corpus exercises hostname, protocol and pathname', () => {
    const seen = new Set<string>();
    for (const lit of URL_LITERALS) for (const p of provableProperties(lit)?.props ?? []) seen.add(p);
    expect([...seen].sort()).toEqual(['hostname', 'pathname', 'protocol']);
  });
});

describe('the properties and shapes the analyser refuses really differ', () => {
  const differ = (lit: string, prop: string): boolean => String(new URL(lit)[prop as 'search']) !== String(quiet(() => legacy.parse(lit))[prop]);
  it('search and hash: null vs empty string', () => expect(differ('https://a.example/x', 'search')).toBe(true));
  it('port: "443" is kept by url.parse and empty on URL', () => expect(differ('https://a.example:443/', 'port')).toBe(true));
  it('dot segments are normalised by URL only', () => expect(differ('https://a.example/a/../b', 'pathname')).toBe(true));
  it('IPv6 hostnames: brackets', () => expect(differ('https://[::1]:3000/x', 'hostname')).toBe(true));
  it('a relative reference throws on URL and not on url.parse', () => {
    expect(() => new URL('/a?b=1')).toThrow();
    expect(quiet(() => legacy.parse('/a?b=1')).pathname).toBe('/a');
  });
  it('the analyser refuses each of those literals', () => {
    expect(provableProperties('https://a.example/a/../b')?.props.has('pathname')).toBe(false);
    expect(provableProperties('https://[::1]:3000/x')).toBeNull();
    expect(provableProperties('/a?b=1')).toBeNull();
    expect(provableProperties('ftp://a.example/')).toBeNull();
    expect(provableProperties('http://0x7f.1/')).toBeNull();
    expect(provableProperties('http://1.2.3.4/')).toBeNull();
    expect(provableProperties('https://a.example:99999/')).toBeNull();
    expect(provableProperties('https://u:p@a.example/')).toBeNull();
    expect(provableProperties('https://a.example/a b')).toBeNull();
    expect(provableProperties('https://a.example\\x')).toBeNull();
    expect(provableProperties('https://a.example/%2e%2e/b')?.props.has('pathname')).toBe(false);
  });
});
