import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInventory } from '../src/commands/inventory.js';
import { attrsOf, brief, expectedFacts, expectItem, find, fixtureDocument, parseExpected } from './inventory-helpers.js';
import { fixturePath } from './phase3-helpers.js';

/**
 * Per-fixture tests (T41): every fixture's EXPECTED.md table is parsed and compared with the engine row by row (id, category, kind, confidence, reason, file, line)
 * and fact by fact (the facts the free-text `attrs` cell states: method, path, scope, prefix, health, names, counts, targets...). The EXPECTED files are hand-derived; where the
 * engine and a re-read of the fixture disagreed, the EXPECTED file was corrected (see HANDOFF section 6), never the test loosened.
 * Then the acceptance tests F1-A01 to F1-A15, F1-A16 to F1-A20, F1-A22, F1-A23, F1-A27 to F1-A29, F1-A31, F1-A32, F1-A43 on the fixtures.
 */
const SERVICE_FIXTURES = [
  'express-service', 'fastify-service', 'nest-service', 'koa-hapi-service', 'kafka-cron-service', 'dynamic-unproven',
  'inconclusive-only', 'lib-package', 'secret-seed-service', 'node14-lockfile-v1',
];

describe('EXPECTED.md tables match the engine', () => {
  for (const fixture of SERVICE_FIXTURES) {
    it(`${fixture}: every row and every stated fact`, () => {
      const expected = parseExpected(fixture);
      expect(expected.length).toBeGreaterThan(0);
      const doc = fixtureDocument(fixture);
      expect(doc.items.map(brief).length, doc.items.map(brief).join('\n')).toBe(expected.length);
      expected.forEach((row, n) => {
        const item = doc.items[n]!;
        const where = `${fixture} ${row.id}: ${brief(item)}`;
        expect(item.id, where).toBe(row.id);
        expect(item.category, where).toBe(row.category);
        expect(item.kind, where).toBe(row.kind);
        expect(item.confidence, where).toBe(row.confidence);
        if (row.reason !== undefined) expect(item.reason, where).toBe(row.reason);
        expect(item.file, where).toBe(row.file);
        expect(item.line, where).toBe(row.line);
        for (const [key, value] of expectedFacts(row)) expect(attrsOf(item)[key], `${where} attr ${key}`).toEqual(value);
      });
    });
  }

  it('minimal-clean: no rows, no items', () => {
    expect(parseExpected('minimal-clean')).toEqual([]);
    expect(fixtureDocument('minimal-clean').items).toEqual([]);
  });
});

describe('express-service (F1-A01 to F1-A09)', () => {
  const doc = fixtureDocument('express-service');
  it('F1-A01 exit 0 and 20 items in order', () => {
    expect(runInventory({ dir: fixturePath('express-service') }).exitCode).toBe(0);
    expect(doc.items).toHaveLength(20);
    expect(doc.items.map((i) => i.id)).toEqual(Array.from({ length: 20 }, (_, n) => `INV-${String(n + 1).padStart(3, '0')}`));
    expect(doc.summary.byCategory).toEqual({
      'http-route': 10, 'message-consumer': 0, 'message-producer': 0, 'scheduled-job': 0, 'datastore-client': 1, 'cache-client': 1, 'http-client': 1,
      'env-var': 4, 'api-spec': 1, 'public-export': 0, 'entry-point': 2, unresolved: 0,
    });
    expect(doc.service).toEqual({ dirName: 'express-service', packageName: 'synthetic-express-service', kind: 'service', nodeDeclared: '>=18', moduleType: 'commonjs' });
    expect(doc.coverage).toEqual({ resolved: 20, total: 20, ratio: 1, byConfidence: { SAFE: 20, REVIEW: 0, UNPROVEN: 0 }, files: { total: 2, analysed: 2, skipped: 0, errored: 0 } });
    expect([doc.verdict, doc.complete, doc.skipped, doc.errors]).toEqual(['FINDINGS', true, [], []]);
    expect(Object.keys(doc)).toEqual(['schema', 'kind', 'nexusVersion', 'service', 'summary', 'items', 'coverage', 'verdict', 'complete', 'skipped', 'errors']);
  });

  it('F1-A02 file and line on every item; no source-text keys anywhere', () => {
    for (const i of doc.items) { expect(typeof i.file).toBe('string'); expect(i.line).toBeGreaterThan(0); }
    const forbidden = new Set(['code', 'text', 'source', 'snippet', 'value']);
    const keys: string[] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x); }
    };
    walk(doc);
    expect(keys.filter((k) => forbidden.has(k))).toEqual([]);
  });

  it('F1-A03 health endpoints', () => {
    expect(doc.items[5]).toMatchObject({ id: 'INV-006', file: 'src/server.js', line: 16, attrs: { method: 'GET', path: '/health', health: 'liveness' } });
    expect(doc.items[6]).toMatchObject({ id: 'INV-007', attrs: { path: '/ready', health: 'readiness' } });
    expect(doc.summary.health).toEqual(['INV-006', 'INV-007']);
  });

  it('F1-A04 app.route().get().put() gives two items at lines 26 and 27', () => {
    expectItem(doc.items, { category: 'http-route', file: 'src/server.js', line: 26, attrs: { method: 'GET', path: '/limits' } });
    expectItem(doc.items, { category: 'http-route', file: 'src/server.js', line: 27, attrs: { method: 'PUT', path: '/limits' } });
  });

  it('F1-A05 mount item with method null; none for app.use(express.json())', () => {
    expectItem(doc.items, { kind: 'express-mount', file: 'src/server.js', line: 14, attrs: { method: null, path: '/accounts' } });
    expect(find(doc.items, { file: 'src/server.js', line: 13 })).toEqual([]);
    expect(doc.items.filter((i) => i.kind === 'express-mount')).toHaveLength(1);
  });

  it('F1-A06 axios client: urlSource env, envVar, no URL attribute', () => {
    const client = find(doc.items, { category: 'http-client' })[0]!;
    expect(attrsOf(client)).toEqual({ package: 'axios', method: 'GET', urlSource: 'env', envVar: 'FX_SERVICE_URL' });
    expect(Object.keys(attrsOf(client))).not.toContain('url');
    expect(Object.keys(attrsOf(client))).not.toContain('destination');
  });

  it('F1-A07 env var names; PORT hasDefault; no value in output', () => {
    expect(doc.summary.envVarNames).toEqual(['DATABASE_URL', 'FX_SERVICE_URL', 'PORT', 'REDIS_URL']);
    expectItem(doc.items, { category: 'env-var', attrs: { name: 'PORT', hasDefault: true } });
    const saved = process.env.PORT;
    process.env.PORT = '4242';
    try {
      const r = runInventory({ dir: fixturePath('express-service') });
      expect(JSON.stringify(r.stdout)).not.toContain('4242');
    } finally { if (saved === undefined) delete process.env.PORT; else process.env.PORT = saved; }
  });

  it('F1-A08 OpenAPI counts and no spec path string', () => {
    expectItem(doc.items, { category: 'api-spec', file: 'openapi.yaml', line: 1, attrs: { specKind: 'openapi', specVersion: '3.0.3', pathCount: 2, operationCount: 3 } });
    const spec = readFileSync(fixturePath('express-service', 'openapi.yaml'), 'utf8');
    const specPaths = [...spec.matchAll(/^ {2}(\/[^\s:]*):/gm)].map((m) => m[1]!);
    expect(specPaths.length).toBe(2);
    const text = JSON.stringify(doc);
    // the spec's own paths may coincide with routes of the service; the spec item itself carries none
    const specItem = find(doc.items, { category: 'api-spec' })[0]!;
    for (const p of specPaths) expect(JSON.stringify(specItem)).not.toContain(p);
    expect(text).not.toContain('operationId');
  });

  it('F1-A09 entry points: main and start; none for the test script', () => {
    expectItem(doc.items, { category: 'entry-point', file: 'package.json', line: 4, attrs: { entryKind: 'main' } });
    expectItem(doc.items, { category: 'entry-point', file: 'package.json', line: 6, attrs: { entryKind: 'script', name: 'start' } });
    expect(find(doc.items, { category: 'entry-point' })).toHaveLength(2);
  });
});

describe('fastify, nest, koa-hapi (F1-A10 to F1-A15)', () => {
  it('F1-A10 fastify: 12 items; GET /internal/ping has prefix /internal, scope plugin', () => {
    const doc = fixtureDocument('fastify-service');
    expect(doc.items).toHaveLength(12);
    expectItem(doc.items, { category: 'http-route', attrs: { method: 'GET', path: '/internal/ping', prefix: '/internal', scope: 'plugin' } });
  });

  it('F1-A11 fastify method array: two items at one line, ordered GET then HEAD', () => {
    const doc = fixtureDocument('fastify-service');
    const same = doc.items.filter((i) => i.file === 'src/app.js' && i.line === 15);
    expect(same.map((i) => attrsOf(i).method)).toEqual(['GET', 'HEAD']);
  });

  it('F1-A12 nest: six routes with the controller prefix joined; line of the method decorator', () => {
    const doc = fixtureDocument('nest-service');
    const r = find(doc.items, { category: 'http-route' });
    expect(r).toHaveLength(6);
    expectItem(doc.items, { category: 'http-route', file: 'src/payments.controller.ts', line: 15, attrs: { method: 'POST', path: '/payments/:id/capture', scope: 'controller', prefix: '/payments' } });
  });

  it('F1-A13 nest: entry targets are REVIEW target-missing with a sourceHint; start is script-not-understood', () => {
    const doc = fixtureDocument('nest-service');
    expectItem(doc.items, { kind: 'main', confidence: 'REVIEW', reason: 'target-missing', attrs: { target: 'dist/main.js', exists: false, sourceHint: 'src/main.ts' } });
    expectItem(doc.items, { kind: 'script', confidence: 'REVIEW', reason: 'target-missing', attrs: { name: 'start:prod', sourceHint: 'src/main.ts' } });
    expectItem(doc.items, { kind: 'script', confidence: 'REVIEW', reason: 'script-not-understood', attrs: { name: 'start', target: null, exists: null } });
    expectItem(doc.items, { kind: 'nest-bootstrap', file: 'src/main.ts', line: 5 });
  });

  it('F1-A14 nest: --fail-on review exits 1; default exits 0', () => {
    expect(runInventory({ dir: fixturePath('nest-service') }).exitCode).toBe(0);
    expect(runInventory({ dir: fixturePath('nest-service'), failOn: 'review' }).exitCode).toBe(1);
    expect(runInventory({ dir: fixturePath('express-service'), failOn: 'review' }).exitCode).toBe(0);
  });

  it('F1-A15 koa prefix joined; hapi method array gives two items', () => {
    const doc = fixtureDocument('koa-hapi-service');
    expectItem(doc.items, { kind: 'koa', attrs: { method: 'GET', path: '/v1/balances/:account', prefix: '/v1' } });
    const arr = doc.items.filter((i) => i.kind === 'hapi' && i.line === 8).map((i) => attrsOf(i).method);
    expect(arr).toEqual(['PATCH', 'PUT']);
  });
});

describe('kafka-cron-service and dynamic-unproven (F1-A16 to F1-A20)', () => {
  const kc = fixtureDocument('kafka-cron-service');

  it('F1-A16 kafkajs consumer and producer', () => {
    expectItem(kc.items, { category: 'message-consumer', kind: 'kafkajs', file: 'src/consumer.js', line: 8, attrs: { destinationKind: 'topic', destination: 'payments.settled', group: 'payments-settlement' } });
    expectItem(kc.items, { category: 'message-producer', kind: 'kafkajs', file: 'src/producer.js', line: 8, attrs: { destination: 'payments.initiated' } });
  });

  it('F1-A17 amqplib consume, sendToQueue, publish', () => {
    expectItem(kc.items, { category: 'message-consumer', kind: 'amqplib', attrs: { destination: 'ledger.events', destinationKind: 'queue' } });
    expectItem(kc.items, { category: 'message-producer', kind: 'amqplib', attrs: { destination: 'ledger.audit', destinationKind: 'queue' } });
    expectItem(kc.items, { category: 'message-producer', kind: 'amqplib', attrs: { destination: 'ledger.exchange', destinationKind: 'exchange', routingKey: 'ledger.created' } });
  });

  it('F1-A18 two cron items SAFE and the setInterval item REVIEW timer-based-job', () => {
    const jobs = find(kc.items, { category: 'scheduled-job' });
    expect(jobs.map((j) => [j.kind, j.confidence])).toEqual([['node-cron', 'SAFE'], ['node-cron', 'SAFE'], ['timer-interval', 'REVIEW']]);
    expectItem(kc.items, { kind: 'timer-interval', reason: 'timer-based-job', attrs: { intervalMs: 60000, schedule: null } });
    expect(runInventory({ dir: fixturePath('kafka-cron-service'), failOn: 'review' }).exitCode).toBe(1);
    expect(kc.summary.envVarNames).toEqual(['AMQP_URL', 'KAFKA_BROKER']);
  });

  it('F1-A19 dynamic-unproven: 5 UNPROVEN with the listed reasons, ratio 0.2857, incomplete', () => {
    const doc = fixtureDocument('dynamic-unproven');
    expect(doc.items).toHaveLength(7);
    expect(find(doc.items, { confidence: 'UNPROVEN' }).map((i) => i.reason)).toEqual(['dynamic-path', 'computed-method', 'dynamic-path', 'computed-property', 'dynamic-require']);
    expect(doc.coverage.ratio).toBe(0.2857);
    expect(doc.complete).toBe(false);
    expect(doc.verdict).toBe('FINDINGS');
  });

  it('F1-A20 dynamic-unproven: --fail-on unproven exits 1; default exits 0', () => {
    expect(runInventory({ dir: fixturePath('dynamic-unproven') }).exitCode).toBe(0);
    expect(runInventory({ dir: fixturePath('dynamic-unproven'), failOn: 'unproven' }).exitCode).toBe(1);
    expect(runInventory({ dir: fixturePath('dynamic-unproven'), failOn: 'review' }).exitCode).toBe(1);
  });
});

describe('verdict fixtures (F1-A22, F1-A23) and libraries (F1-A27 to F1-A29)', () => {
  it('F1-A22 inconclusive-only', () => {
    const r = runInventory({ dir: fixturePath('inconclusive-only') });
    const doc = fixtureDocument('inconclusive-only');
    expect(r.exitCode).toBe(0);
    expect([doc.verdict, doc.complete, doc.items.length, doc.service.kind]).toEqual(['INCONCLUSIVE', false, 1, 'unknown']);
    expect(runInventory({ dir: fixturePath('inconclusive-only'), failOn: 'unproven' }).exitCode).toBe(1);
  });

  it('F1-A23 minimal-clean', () => {
    for (const failOn of ['none', 'review', 'unproven']) {
      const r = runInventory({ dir: fixturePath('minimal-clean'), failOn });
      expect(r.exitCode).toBe(0);
    }
    const doc = fixtureDocument('minimal-clean');
    expect([doc.verdict, doc.complete, doc.items, doc.coverage.ratio, doc.coverage.files]).toEqual(['CLEAN', true, [], 1, { total: 1, analysed: 1, skipped: 0, errored: 0 }]);
  });

  it('F1-A27 lib-package: library kind, public exports with arity and async, internalHelper absent', () => {
    const doc = fixtureDocument('lib-package');
    expect(doc.service.kind).toBe('library');
    const exports = find(doc.items, { category: 'public-export' });
    expect(exports).toHaveLength(6);
    expect(exports.map((e) => attrsOf(e).name)).not.toContain('internalHelper');
    expect(find(doc.items, { category: 'public-export', file: 'src/index.js' }).map((e) => attrsOf(e).name)).not.toContain('round2');
    expectItem(doc.items, { category: 'public-export', attrs: { name: 'fetchRate', async: true, arity: 3, exportKind: 'function' } });
    expectItem(doc.items, { category: 'public-export', attrs: { name: 'VERSION', exportKind: 'value', arity: null, async: null, definedAt: 'src/index.js:15' } });
  });

  it('F1-A28 lib-package with --kind service has no public-export items', () => {
    const doc = fixtureDocument('lib-package', { kind: 'service' });
    expect(find(doc.items, { category: 'public-export' })).toEqual([]);
    expect(doc.service.kind).toBe('service');
  });

  it('F1-A29 lib-package exports subpath items at package.json lines 6 and 7', () => {
    const doc = fixtureDocument('lib-package');
    expectItem(doc.items, { kind: 'exports', file: 'package.json', line: 6, attrs: { name: '.', target: 'src/index.js' } });
    expectItem(doc.items, { kind: 'exports', file: 'package.json', line: 7, attrs: { name: './math', target: 'src/math.js' } });
  });

  it('public exports never carry parameter names, types, bodies or comments', () => {
    const text = JSON.stringify(fixtureDocument('lib-package'));
    for (const word of ['amount', 'currency', 'opts', 'Math.round', 'value * 100', 'strict']) expect(text).not.toContain(word);
  });
});

describe('secret-seed-service and node14-lockfile-v1 (F1-A31, F1-A32, F1-A43)', () => {
  it('F1-A31 the secret-like segment is redacted: REVIEW redacted-literal, pathRedacted true', () => {
    const doc = fixtureDocument('secret-seed-service');
    expectItem(doc.items, { category: 'http-route', file: 'src/app.js', line: 10, confidence: 'REVIEW', reason: 'redacted-literal', attrs: { path: '/hook/{redacted}', pathRedacted: true } });
  });

  it('F1-A32 SERVICE_TOKEN: hasDefault true, sensitiveName true, no default value', () => {
    const doc = fixtureDocument('secret-seed-service');
    expectItem(doc.items, { category: 'env-var', attrs: { name: 'SERVICE_TOKEN', hasDefault: true, sensitiveName: true } });
    expect(JSON.stringify(doc)).not.toContain('FAKE_');
  });

  it('F1-A43 node14-lockfile-v1: route /ping and main; nodeDeclared 14.x', () => {
    const doc = fixtureDocument('node14-lockfile-v1');
    expect(doc.items).toHaveLength(2);
    expect(doc.service.nodeDeclared).toBe('14.x');
    expectItem(doc.items, { category: 'http-route', attrs: { path: '/ping', health: 'liveness' } });
    expectItem(doc.items, { category: 'entry-point', kind: 'main' });
  });
});
