import { describe, it, expect, vi, afterEach } from 'vitest';
import { EXPECTED_ROWS, check, jsonOf, leapCli, nodeService, CATALOG } from './leap-support.js';

// F3-A15 NEGATIVE (network): node:net, http, https, dns, tls (and the global fetch) are replaced by stubs that throw. The command behaves as F3-A01.

const net = vi.hoisted(() => {
  const state = { calls: [] as string[] };
  const boom = (label: string) => (): never => { state.calls.push(label); throw new Error(`network access is forbidden in this test (${label})`); };
  const module = (name: string, names: string[]) => {
    const out: Record<string, unknown> = {};
    for (const n of names) out[n] = boom(`${name}.${n}`);
    out.default = { ...out };
    return out;
  };
  return { state, module };
});

vi.mock('node:net', () => net.module('net', ['connect', 'createConnection', 'createServer', 'Socket', 'Server', 'isIP', 'isIPv4', 'isIPv6']));
vi.mock('node:http', () => net.module('http', ['request', 'get', 'createServer', 'Agent', 'Server', 'ClientRequest']));
vi.mock('node:https', () => net.module('https', ['request', 'get', 'createServer', 'Agent', 'Server']));
vi.mock('node:dns', () => net.module('dns', ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'promises']));
vi.mock('node:tls', () => net.module('tls', ['connect', 'createServer', 'TLSSocket', 'createSecureContext']));

afterEach(() => { net.state.calls.length = 0; });

describe('F3-A15 the command makes no network call', () => {
  it('with throwing stubs for net, http, https, dns, tls and fetch the output equals the normal run and no stub was called', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => { net.state.calls.push('fetch'); throw new Error('fetch is forbidden in this test'); }) as typeof fetch;
    try {
      const dir = nodeService();
      const r = await check(dir);
      expect(r.exitCode).toBe(1);
      expect(jsonOf(r).dependencies).toEqual(EXPECTED_ROWS);
      const text = await check(dir, ['--format', 'text']);
      expect(text.exitCode).toBe(1);
      expect((await leapCli(['leap', 'validate-catalog', CATALOG])).exitCode).toBe(0);
      expect((await leapCli(['leap', 'template'])).exitCode).toBe(0);
    } finally { globalThis.fetch = realFetch; }
    expect(net.state.calls).toEqual([]);
  });

  it('the stubs really throw (so a command that used them would fail this test)', async () => {
    const http = await import('node:http');
    expect(() => (http as any).request()).toThrow(/forbidden/);
    expect(net.state.calls).toContain('http.request');
  });
});
