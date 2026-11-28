import { describe, it, expect } from 'vitest';
import { containsCanary, configuredCanaries, egressCheck, egressRefusal, type EgressCode, type EgressMode } from '../src/core/egress.js';
import { FAKE_ENV_VALUE_DO_NOT_READ, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FAKE_TOKEN_DO_NOT_READ, LEDGER_HEADS } from './phase3-helpers.js';

// T40 (SPEC 0.6, SL-8, C-05): every pattern has a positive and a near-miss negative; strict vs standard.
const NO_ENV = {};
const check = (v: unknown, mode: EgressMode, extra: { canaries?: string[]; env?: Record<string, string> } = {}) => egressCheck(v, { mode, env: NO_ENV, ...extra });
const code = (v: unknown, mode: EgressMode): EgressCode | null => { const r = check(v, mode); return r.ok ? null : r.code; };

// 32 hex characters and 40 base64 characters
const HEX32 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const B64_40 = 'Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFy';

describe('egressCheck: patterns (each with a positive and a near miss)', () => {
  const rows: Array<{ name: string; hit: string; miss: string; code: EgressCode; strictOnly?: boolean }> = [
    { name: 'built-in canary (secret)', hit: 'x ' + FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, miss: 'FAKE_SECRET_DO_NOT', code: 'CANARY' },
    { name: 'built-in canary (env value)', hit: FAKE_ENV_VALUE_DO_NOT_READ, miss: 'FAKE_ENV_VALUE', code: 'CANARY' },
    { name: 'built-in canary (token)', hit: FAKE_TOKEN_DO_NOT_READ, miss: 'fake_token_do_not_read', code: 'CANARY' },
    { name: 'private key header', hit: '-----BEGIN RSA PRIVATE KEY-----', miss: '-----BEGIN PUBLIC KEY-----', code: 'PRIVATE_KEY' },
    { name: 'certificate header', hit: '-----BEGIN CERTIFICATE-----', miss: 'BEGIN CERTIFICATE', code: 'PRIVATE_KEY' },
    { name: 'AWS access key id', hit: 'id AKIAIOSFODNN7EXAMPLE end', miss: 'AKIAIOSFODNN7EXAMPL', code: 'AWS_ACCESS_KEY' },
    { name: 'JWT shape', hit: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig', miss: 'eyJhbGciOiJIUzI1NiJ9.payload', code: 'JWT' },
    { name: 'Bearer token', hit: 'Authorization: Bearer abcdefgh12345', miss: 'Bearer short', code: 'BEARER_TOKEN' },
    { name: 'URL credentials', hit: 'postgres://svc:pw@db.invalid:5432/app', miss: 'https://db.invalid:5432/app@x', code: 'URL_CREDENTIALS' },
    { name: '32 hex run', hit: HEX32, miss: HEX32.slice(0, 31), code: 'LONG_HEX_RUN', strictOnly: true },
    { name: '40 base64 run', hit: B64_40, miss: B64_40.slice(0, 39), code: 'LONG_BASE64_RUN', strictOnly: true },
  ];
  for (const r of rows) {
    it(`${r.name}: hit refused, near miss passes (strict)`, () => {
      expect(code(r.hit, 'strict')).toBe(r.code);
      expect(code(r.miss, 'strict')).toBeNull();
    });
    it(`${r.name}: ${r.strictOnly ? 'passes in standard mode (it is a run-length rule)' : 'refused in standard mode too'}`, () => {
      expect(code(r.hit, 'standard')).toBe(r.strictOnly ? null : r.code);
    });
  }
  it('31 hex characters pass strict mode, 32 fail; a 40-char sha1 and a 64-char sha256 fail strict and pass standard', () => {
    expect(check('a'.repeat(31), 'strict').ok).toBe(true);
    expect(check('a'.repeat(32), 'strict').ok).toBe(false);
    expect(check(LEDGER_HEADS[19], 'strict').ok).toBe(false);
    expect(check(LEDGER_HEADS[19], 'standard').ok).toBe(true);
    expect(check({ head: LEDGER_HEADS[19], other: 'a'.repeat(40) }, 'standard').ok).toBe(true);
  });
  it('ordinary route paths, topics, package names and env names pass strict mode', () => {
    const ok = { routes: ['/accounts/:id', '/api/v1/payments/{id}/status', 'payments.settled', 'orders-created'], pkgs: ['@scope/pkg-name', 'express'], env: ['DATABASE_URL', 'PORT'], file: 'src/routes/accounts.js:12' };
    expect(check(ok, 'strict').ok).toBe(true);
  });
  it('known false positive (R-23): a 40+ character path of letters, digits and slashes is refused in strict mode, a dashed one is not', () => {
    expect(check('/api/v1/customers/accounts/transactions/history', 'strict').ok).toBe(false);
    expect(check('/api/v1/customer-accounts/transaction-history/items', 'strict').ok).toBe(true);
  });
});

describe('egressCheck: fields are JSON paths, values are never returned', () => {
  it('reports the path of the first hit in an object (keys, nested objects, arrays)', () => {
    const out = { schema: 1, items: [{ id: 'INV-001', attrs: { path: '/a' } }, { id: 'INV-002', attrs: { path: '/hook/' + FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E } }] };
    expect(check(out, 'strict')).toEqual({ ok: false, field: 'items[1].attrs.path', code: 'CANARY' });
  });
  it('a poisoned item at index 3 is reported as items[3].attrs.path (the seeded-secret refusal test of F1-A34)', () => {
    const items = [0, 1, 2, 3].map((i) => ({ attrs: { path: i === 3 ? FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E : '/ok' } }));
    const r = check({ items }, 'strict');
    expect(r).toEqual({ ok: false, field: 'items[3].attrs.path', code: 'CANARY' });
    expect(egressRefusal(r as { ok: false; field: string; code: EgressCode })).toBe('refusing to write output (possible secret in items[3].attrs.path)');
  });
  it('a root string and a root array', () => {
    expect(check(FAKE_TOKEN_DO_NOT_READ, 'standard')).toMatchObject({ ok: false, field: '$' });
    expect(check(['ok', FAKE_TOKEN_DO_NOT_READ], 'standard')).toMatchObject({ field: '[1]' });
  });
  it('a key that is itself a hit is reported as {key} and never printed; odd keys are bracketed', () => {
    const r = check({ items: { [FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E]: 1 } }, 'strict');
    expect(r).toEqual({ ok: false, field: 'items.{key}', code: 'CANARY' });
    expect(JSON.stringify(r)).not.toContain('FAKE_');
    expect(check({ 'a b': { c: FAKE_TOKEN_DO_NOT_READ } }, 'strict')).toMatchObject({ field: '["a b"].c' });
  });
  it('the result never contains the matched value', () => {
    for (const v of [FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, HEX32, 'postgres://svc:pw@db.invalid/x', 'Bearer abcdefgh12345']) {
      expect(JSON.stringify(check({ x: v }, 'strict'))).not.toContain(v);
    }
  });
  it('serialised text: a JSON document gives a JSON path, jsonl gives a line, csv and text give a line or $', () => {
    expect(check(JSON.stringify({ a: { b: FAKE_ENV_VALUE_DO_NOT_READ } }, null, 2), 'strict')).toEqual({ ok: false, field: 'a.b', code: 'CANARY' });
    expect(check('{"a":1}\n{"b":"' + FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E + '"}\n', 'strict')).toEqual({ ok: false, field: 'line 2 b', code: 'CANARY' });
    expect(check('id,path\nINV-001,/ok\nINV-002,' + FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E + '\n', 'strict')).toEqual({ ok: false, field: 'line 3', code: 'CANARY' });
    expect(check('plain ' + FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, 'strict')).toEqual({ ok: false, field: '$', code: 'CANARY' });
    expect(check('plain text\n', 'strict').ok).toBe(true);
    expect(check('{"a":"' + HEX32 + '"}', 'standard').ok).toBe(true);
  });
  it('numbers, booleans, null, undefined and empty containers pass', () => {
    expect(check({ a: 1, b: true, c: null, d: undefined, e: [], f: {} }, 'strict').ok).toBe(true);
    expect(check(null, 'strict').ok).toBe(true);
  });
  it('absurd nesting is refused rather than recursed', () => {
    let deep: unknown = 'x';
    for (let i = 0; i < 300; i++) deep = { a: deep };
    expect(check(deep, 'strict')).toMatchObject({ ok: false, code: 'TOO_DEEP' });
  });
  it('is deterministic', () => {
    const v = { a: [FAKE_TOKEN_DO_NOT_READ], b: FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E };
    expect(check(v, 'strict')).toEqual(check(v, 'strict'));
  });
});

describe('NEXUS_CANARIES and canary options', () => {
  it('reads a comma-separated list from the environment, ignoring blanks; entries are literal and case-sensitive', () => {
    const env = { NEXUS_CANARIES: ' Alpha-Seed , ,beta.seed,' };
    expect(configuredCanaries({ env })).toEqual(['Alpha-Seed', 'beta.seed']);
    expect(check({ a: 'xx Alpha-Seed yy' }, 'standard', { env })).toEqual({ ok: false, field: 'a', code: 'CANARY' });
    expect(check({ a: 'betaXseed' }, 'standard', { env }).ok).toBe(true); // "." is not a wildcard
    expect(check({ a: 'alpha-seed' }, 'standard', { env }).ok).toBe(true);
  });
  it('a canary in a key or in a path segment is a hit; opts.canaries add to the environment list', () => {
    expect(check({ 'seed-9': 1 }, 'strict', { canaries: ['seed-9'] })).toEqual({ ok: false, field: '{key}', code: 'CANARY' });
    expect(check('/hook/seed-9/x', 'strict', { canaries: ['seed-9'] }).ok).toBe(false);
    expect(configuredCanaries({ env: { NEXUS_CANARIES: 'a1' }, canaries: ['b2', 'a1', ''] })).toEqual(['a1', 'b2']);
  });
  it('reads process.env by default', () => {
    const prev = process.env.NEXUS_CANARIES;
    process.env.NEXUS_CANARIES = 'zz-canary-zz';
    try {
      expect(egressCheck({ a: 'zz-canary-zz' }, { mode: 'standard' }).ok).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.NEXUS_CANARIES; else process.env.NEXUS_CANARIES = prev;
    }
    expect(egressCheck({ a: 'zz-canary-zz' }, { mode: 'standard' }).ok).toBe(true);
  });
  it('containsCanary: built-in and configured', () => {
    expect(containsCanary('a' + FAKE_TOKEN_DO_NOT_READ, { env: NO_ENV })).toBe(true);
    expect(containsCanary('abc', { env: NO_ENV })).toBe(false);
    expect(containsCanary('has MYSEED inside', { env: { NEXUS_CANARIES: 'MYSEED' } })).toBe(true);
  });
});
