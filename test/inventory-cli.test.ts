import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runInventory } from '../src/commands/inventory.js';
import { registerInventory } from '../src/cli/register-inventory.js';
import { CATEGORIES } from '../src/inventory/types.js';
import { CSV_HEADER, csvCell, csvRow } from '../src/inventory/render.js';
import { runCli } from './cli-harness.js';
import { attrsOf, docOf, expectItem, find, fixtureDocument, makeDir } from './inventory-helpers.js';
import { fixturePath, listFixtures, makeServiceCopy, seedsIn, SEED_FRAGMENTS, SEEDS, snapshotTree, tempDir, treeChangesSince } from './phase3-helpers.js';
import type { Item } from '../src/inventory/types.js';

/** Formats, --out, flags, safety and the negative acceptance tests of F1 (T41): F1-A21, A24 to A26, A30, A33 to A42, A44 to A47. */

const run = (args: string[]) => runCli(registerInventory, ['inventory', ...args]);
const SERVICE = { 'src/app.js': "const express = require('express');\nconst app = express();\napp.get('/x', (req, res) => res.end());\n" };

describe('formats (F1-A36, F1-A37, F1-A38)', () => {
  it('F1-A36 jsonl on express: 22 lines, header, 20 items, summary', async () => {
    const r = await run([fixturePath('express-service'), '--format', 'jsonl']);
    expect(r.exitCode).toBe(0);
    const lines = r.stdout.split('\n');
    expect(lines.pop()).toBe('');
    expect(lines).toHaveLength(22);
    const parsed = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(parsed.map((p) => p.type)).toEqual(['header', ...Array(20).fill('item'), 'summary']);
    expect(parsed[0]).toMatchObject({ schema: 1, kind: 'nexus-inventory', service: { dirName: 'express-service' } });
    expect(parsed[21]).toMatchObject({ verdict: 'FINDINGS', complete: true, skipped: [], errors: [] });
    expect(r.stdout).not.toContain('\r');
  });

  it('F1-A37 csv on express: exact header, 21 rows, CRLF, INV-006 row', async () => {
    const r = await run([fixturePath('express-service'), '--format', 'csv']);
    expect(r.exitCode).toBe(0);
    expect(r.stdout.endsWith('\r\n')).toBe(true);
    const rows = r.stdout.split('\r\n');
    expect(rows.pop()).toBe('');
    expect(rows).toHaveLength(21);
    expect(rows[0]).toBe('id,category,kind,confidence,reason,file,line,method,path,destination,name,detail');
    expect(rows[0]).toBe(CSV_HEADER.join(','));
    expect(rows[6]).toBe('INV-006,http-route,express,SAFE,,src/server.js,16,GET,/health,,,health=liveness;pathRedacted=false;prefix=;scope=app');
    expect(rows[13]).toBe('INV-013,http-client,axios,SAFE,,src/server.js,22,GET,,,axios,envVar=FX_SERVICE_URL;urlSource=env');
    expect(r.stdout.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('csv columns for messages and jobs: destination, schedule or interval, name', async () => {
    const r = await run([fixturePath('kafka-cron-service'), '--format', 'csv']);
    const rows = r.stdout.split('\r\n');
    expect(rows.find((l) => l.includes('payments.settled'))).toBe('INV-002,message-consumer,kafkajs,SAFE,,src/consumer.js,8,,,payments.settled,,destinationKind=topic;group=payments-settlement;routingKey=');
    expect(rows.find((l) => l.includes('*/5'))).toBe('INV-007,scheduled-job,node-cron,SAFE,,src/jobs.js,7,,,*/5 * * * *,,intervalMs=;name=');
    expect(rows.find((l) => l.includes('timer-interval'))).toBe('INV-008,scheduled-job,timer-interval,REVIEW,timer-based-job,src/jobs.js,9,,,60000,,name=;schedule=');
  });

  it('F1-A38 csv formula guard and RFC 4180 quoting', () => {
    expect(csvCell('-X')).toBe("'-X");
    expect(csvCell('=cmd')).toBe("'=cmd");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('@sum')).toBe("'@sum");
    expect(csvCell('\tx')).toBe("'\tx");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(7)).toBe('7');
    const item: Item = { id: 'INV-001', category: 'env-var', kind: 'process-env', confidence: 'SAFE', reason: null, file: 'a.js', line: 1, attrs: { name: '-X', hasDefault: false, sensitiveName: false } };
    expect(csvRow(item)).toBe("INV-001,env-var,process-env,SAFE,,a.js,1,,,,'-X,hasDefault=false;sensitiveName=false");
  });

  it('json output of the CLI is the two-space indented document', async () => {
    const r = await run([fixturePath('minimal-clean')]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout.startsWith('{\n  "schema": 1,\n  "kind": "nexus-inventory"')).toBe(true);
    expect(JSON.parse(r.stdout).verdict).toBe('CLEAN');
  });
});

describe('flags and usage errors (F1-A42 and friends)', () => {
  it('F1-A42 unknown category: exit 2 listing the valid names, nothing on stdout', async () => {
    const r = await run([fixturePath('express-service'), '--category', 'nope']);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('nope');
    for (const c of CATEGORIES) expect(r.stderr).toContain(c);
  });

  it('invalid --format, --kind, --literals and --fail-on values exit 2', () => {
    const dir = fixturePath('minimal-clean');
    for (const bad of [{ format: 'xml' }, { kind: 'both' }, { literals: 'some' }, { failOn: 'maybe' }]) {
      const r = runInventory({ dir, ...bad });
      expect(r.exitCode, JSON.stringify(bad)).toBe(2);
      expect(r.stdout).toBeUndefined();
      expect(r.stderr?.[0]).toMatch(/^--/);
    }
  });

  it('a missing directory and a file instead of a directory exit 2', () => {
    const base = tempDir();
    expect(runInventory({ dir: path.join(base, 'absent') }).exitCode).toBe(2);
    writeFileSync(path.join(base, 'f.txt'), 'x');
    const r = runInventory({ dir: path.join(base, 'f.txt') });
    expect(r.exitCode).toBe(2);
    expect(r.stderr?.[0]).toContain('not a directory');
  });

  it('--category is repeatable and ids are renumbered (F1-A41)', async () => {
    const one = docOf(fixturePath('express-service'), { category: ['http-route'] });
    expect(one.items).toHaveLength(10);
    expect(one.items.map((i) => i.id)).toEqual(Array.from({ length: 10 }, (_, n) => `INV-${String(n + 1).padStart(3, '0')}`));
    expect(one.summary.total).toBe(10);
    expect(one.coverage.total).toBe(10);
    const two = docOf(fixturePath('express-service'), { category: ['env-var', 'http-client'] });
    expect(two.items.map((i) => i.category)).toEqual(['http-client', 'env-var', 'env-var', 'env-var', 'env-var']);
    const cli = await run([fixturePath('express-service'), '--category', 'env-var', '--category', 'api-spec']);
    expect(JSON.parse(cli.stdout).summary.total).toBe(5);
  });

  it('the verdict of a filtered run still sees UNPROVEN items the filter hides', () => {
    const filtered = docOf(fixturePath('dynamic-unproven'), { category: ['entry-point'] });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.complete).toBe(false);
    const none = docOf(fixturePath('inconclusive-only'), { category: ['http-route'] });
    expect(none.items).toEqual([]);
    expect(none.verdict).toBe('INCONCLUSIVE');
    const clean = docOf(fixturePath('express-service'), { category: ['message-consumer'] });
    expect(clean.verdict).toBe('CLEAN');
  });

  it('--kind library produces public-export items for a package that has routes', () => {
    const dir = makeDir({ 'src/index.js': "const express = require('express'); const app = express(); app.get('/a', h);\nmodule.exports = { app };\n" }, { pkg: { name: 'x', main: 'src/index.js' } });
    expect(docOf(dir).service.kind).toBe('service');
    expect(find(docOf(dir).items, { category: 'public-export' })).toEqual([]);
    const forced = docOf(dir, { kind: 'library' });
    expect(forced.service.kind).toBe('library');
    expectItem(forced.items, { category: 'public-export', attrs: { name: 'app' } });
  });

  it('--literals none (F1-A35): no path, destination or schedule values; health kept', () => {
    const doc = docOf(fixturePath('express-service'), { literals: 'none' });
    expect(doc.items).toHaveLength(20);
    for (const i of doc.items) {
      const a = attrsOf(i);
      if (i.category === 'http-route') { expect(a.path).toBeNull(); expect(a.prefix).toBeNull(); }
    }
    expect(doc.summary.health).toEqual(['INV-006', 'INV-007']);
    expect(find(doc.items, { category: 'http-route' }).filter((i) => attrsOf(i).health !== null)).toHaveLength(2);
    expectItem(doc.items, { category: 'api-spec', attrs: { specVersion: '3.0.3' } });
    const text = JSON.stringify(doc);
    for (const p of ['/health', '/ready', '/accounts', '/transfers', '/limits', '/:id']) expect(text).not.toContain(`"${p}"`);
    const kc = docOf(fixturePath('kafka-cron-service'), { literals: 'none' });
    const kcText = JSON.stringify(kc);
    for (const v of ['payments.settled', 'payments.initiated', 'ledger.events', 'ledger.exchange', 'ledger.created', '0 2 * * *', '*/5 * * * *']) expect(kcText).not.toContain(v);
    expectItem(kc.items, { kind: 'timer-interval', attrs: { intervalMs: 60000 } });
    expect(kc.items.map((i) => i.id)).toEqual(docOf(fixturePath('kafka-cron-service')).items.map((i) => i.id));
  });

  it('--fail-on without a threshold item exits 0 and the thresholds are monotone', () => {
    const dir = makeDir({ 'src/a.js': "const express = require('express'); const app = express(); app.get('/a/' + id, h);\n" });
    expect(runInventory({ dir, failOn: 'unproven' }).exitCode).toBe(0);
    expect(runInventory({ dir, failOn: 'review' }).exitCode).toBe(1);
    expect(runInventory({ dir }).exitCode).toBe(0);
  });
});

describe('--out (F1-A39)', () => {
  it('writes the chosen format to a new file outside the service and prints a summary', async () => {
    const svc = makeServiceCopy('express-service');
    const outDir = tempDir();
    for (const format of ['json', 'jsonl', 'csv'] as const) {
      const out = path.join(outDir, `inv.${format}`);
      const r = await run([svc, '--format', format, '--out', out]);
      expect(r.exitCode).toBe(0);
      expect(JSON.parse(r.stdout)).toEqual({ wrote: out, format, items: 20, verdict: 'FINDINGS', complete: true });
      const text = readFileSync(out, 'utf8');
      if (format === 'json') expect(JSON.parse(text).items).toHaveLength(20);
      if (format === 'jsonl') expect(text.trimEnd().split('\n')).toHaveLength(22);
      if (format === 'csv') expect(text.startsWith(CSV_HEADER.join(',') + '\r\n')).toBe(true);
    }
  });

  it('--out inside the service directory exits 2 and leaves the directory unchanged; an existing file exits 2', async () => {
    const svc = makeServiceCopy('express-service');
    const before = snapshotTree(svc);
    const r = await run([svc, '--out', path.join(svc, 'inventory.json')]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr.startsWith('nexus: ')).toBe(true);
    expect(treeChangesSince(before, svc)).toEqual([]);
    const sub = await run([svc, '--out', path.join(svc, 'src', 'new', 'inv.json')]);
    expect(sub.exitCode).toBe(2);
    expect(treeChangesSince(before, svc)).toEqual([]);

    const outDir = tempDir();
    const existing = path.join(outDir, 'exists.json');
    writeFileSync(existing, 'keep me');
    const again = await run([svc, '--out', existing]);
    expect(again.exitCode).toBe(2);
    expect(readFileSync(existing, 'utf8')).toBe('keep me');
    const missingParent = await run([svc, '--out', path.join(outDir, 'nope', 'x.json')]);
    expect(missingParent.exitCode).toBe(2);
    expect(existsSync(path.join(outDir, 'nope'))).toBe(false);
  });

  it('a run that exits 1 still writes the file', async () => {
    const out = path.join(tempDir(), 'n.json');
    const r = await run([fixturePath('nest-service'), '--fail-on', 'review', '--out', out]);
    expect(r.exitCode).toBe(1);
    expect(existsSync(out)).toBe(true);
  });
});

describe('safety: seeded secrets and egress (F1-A30, F1-A33, F1-A34)', () => {
  it('F1-A30 secret-seed: no seed or fragment in stdout, stderr, out files (json, jsonl, csv) or the audit log', async () => {
    for (const format of ['json', 'jsonl', 'csv']) {
      for (const literals of ['safe', 'none']) {
        const svc = makeServiceCopy('secret-seed-service');
        const outDir = tempDir();
        const out = path.join(outDir, `o.${format}`);
        const audit = path.join(outDir, 'audit.jsonl');
        const toStdout = await run([svc, '--format', format, '--literals', literals, '--audit-log', path.join(outDir, 'a1.jsonl')]);
        const toFile = await run([svc, '--format', format, '--literals', literals, '--out', out, '--audit-log', audit]);
        expect(toStdout.exitCode).toBe(0);
        expect(toFile.exitCode).toBe(0);
        const texts = { stdout: toStdout.stdout, stderr: toStdout.stderr + toFile.stderr, out: readFileSync(out, 'utf8'), fileStdout: toFile.stdout, audit: readFileSync(audit, 'utf8') };
        expect(seedsIn(texts, SEED_FRAGMENTS), `${format}/${literals}`).toEqual([]);
        for (const seed of SEEDS) for (const t of Object.values(texts)) expect(t).not.toContain(seed);
      }
    }
  });

  it('F1-A33 the .env of the secret-seed copy exists but is never opened', async () => {
    const { createFsSpy } = await import('./phase3-helpers.js');
    const svc = makeServiceCopy('secret-seed-service');
    expect(existsSync(path.join(svc, '.env'))).toBe(true);
    const spy = createFsSpy();
    try { runInventory({ dir: svc }); } finally { spy.restore(); }
    expect(spy.forbiddenReads()).toEqual([]);
    expect(spy.calls.length).toBeGreaterThan(0);
  });

  const poison = (name: string) => (items: import('../src/inventory/types.js').RawItem[]) => [
    ...items,
    { category: 'env-var' as const, kind: 'process-env', confidence: 'SAFE' as const, reason: null, file: 'a.js', line: 1, attrs: { name, hasDefault: false, sensitiveName: false } },
  ];

  it('F1-A34 egress: a poisoned item makes the command exit 2, print the refusal, and write nothing', async () => {
    const saved = process.env.NEXUS_CANARIES;
    process.env.NEXUS_CANARIES = 'SYN_CANARY_77';
    try {
      const svc = makeServiceCopy('express-service');
      const out = path.join(tempDir(), 'poisoned.json');
      const r = runInventory({ dir: svc, out, testHook: poison('SYN_CANARY_77') });
      expect(r.exitCode).toBe(2);
      expect(r.stdout).toBeUndefined();
      expect(r.stdoutText).toBeUndefined();
      expect(r.stderr?.join('\n')).toContain('refusing to write output');
      expect(JSON.stringify(r)).not.toContain('SYN_CANARY_77');
      expect(existsSync(out)).toBe(false);
      for (const format of ['json', 'jsonl', 'csv']) {
        const p = runInventory({ dir: svc, format, testHook: poison('SYN_CANARY_77') });
        expect(p.exitCode).toBe(2);
        expect(JSON.stringify(p)).not.toContain('SYN_CANARY_77');
      }
      const clean = runInventory({ dir: svc, out: path.join(tempDir(), 'ok.json') });
      expect(clean.exitCode).toBe(0);
    } finally { if (saved === undefined) delete process.env.NEXUS_CANARIES; else process.env.NEXUS_CANARIES = saved; }
  });

  it('egress also refuses the built-in canary and a long hex run inside a poisoned item', () => {
    const svc = makeServiceCopy('express-service');
    for (const name of ['FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E', 'a'.repeat(8) + '0123456789abcdef0123456789abcdef']) {
      const r = runInventory({ dir: svc, testHook: poison(name) });
      expect(r.exitCode, name).toBe(2);
      expect(r.stdout).toBeUndefined();
      expect(r.stderr?.[0]).toMatch(/^refusing to write output \(possible secret in /);
    }
  });
});

describe('negative verdict tests (F1-A21, F1-A24, F1-A25, F1-A26)', () => {
  it('F1-A21 property: UNPROVEN, skipped or errored never gives CLEAN (all fixtures plus generated cases)', () => {
    const dirs = listFixtures().map((f) => fixturePath(f));
    dirs.push(makeDir({ 'big.js': Buffer.alloc(3 * 1024 * 1024, 0x61) }));
    dirs.push(makeDir({ 'bin.js': Buffer.from([0x63, 0xff, 0xfe, 0x00]) }));
    dirs.push(makeDir({ 'bad.js': 'const = ;\n' }));
    dirs.push(makeDir({ 'a.js': 'const n = require(name);\n' }));
    let checked = 0;
    for (const dir of dirs) {
      const r = runInventory({ dir });
      if (r.stdout === undefined) continue;
      const doc = r.stdout as ReturnType<typeof docOf>;
      checked++;
      const unknown = doc.items.some((i) => i.confidence === 'UNPROVEN') || doc.skipped.length > 0 || doc.errors.length > 0;
      if (unknown) { expect(doc.verdict, dir).not.toBe('CLEAN'); expect(doc.complete, dir).toBe(false); }
      if (doc.verdict === 'CLEAN') { expect(doc.items).toEqual([]); expect(doc.complete).toBe(true); }
    }
    expect(checked).toBeGreaterThan(15);
  });

  it('F1-A24 minimal-clean plus a 3 MiB source file: not CLEAN, skipped too-large', () => {
    const dir = makeDir({ 'src/index.js': "'use strict';\n", 'src/big.js': Buffer.alloc(3 * 1024 * 1024, 0x2f) });
    const r = runInventory({ dir });
    const doc = r.stdout as ReturnType<typeof docOf>;
    expect(r.exitCode).toBe(0);
    expect(doc.skipped).toEqual([{ file: 'src/big.js', reason: 'too-large' }]);
    expect(doc.verdict).toBe('INCONCLUSIVE');
    expect(doc.complete).toBe(false);
    expect(doc.coverage.files).toEqual({ total: 2, analysed: 1, skipped: 1, errored: 0 });
  });

  it('F1-A25 a non-UTF-8 file is skipped not-utf8 and the verdict is INCONCLUSIVE', () => {
    const dir = makeDir({ 'src/index.js': "'use strict';\n", 'src/latin.js': Buffer.from([0x63, 0x6f, 0x6e, 0x73, 0x74, 0x20, 0xe9, 0x0a]) });
    const doc = docOf(dir);
    expect(doc.skipped).toEqual([{ file: 'src/latin.js', reason: 'not-utf8' }]);
    expect(doc.verdict).toBe('INCONCLUSIVE');
  });

  it('a symbolic link to a source file is skipped as symlink, never followed', () => {
    const dir = makeDir({ 'src/real.js': "'use strict';\n" });
    symlinkSync(path.join(dir, 'src', 'real.js'), path.join(dir, 'src', 'link.js'));
    const doc = docOf(dir);
    expect(doc.skipped).toEqual([{ file: 'src/link.js', reason: 'symlink' }]);
    expect(doc.verdict).not.toBe('CLEAN');
  });

  it('F1-A26 a syntax error: exit 2, PARSE_ERROR, no error text or source line in any output; the rest is still processed', async () => {
    const dir = makeDir({
      'src/ok.js': "const express = require('express'); const app = express(); app.get('/ok', h);\n",
      'src/bad.js': 'const = SECRET_SOURCE_LINE_XYZ(;\nfunction ( {\n',
    });
    const r = runInventory({ dir });
    expect(r.exitCode).toBe(2);
    const doc = r.stdout as ReturnType<typeof docOf>;
    expect(doc.errors).toEqual([{ file: 'src/bad.js', code: 'PARSE_ERROR' }]);
    expect(doc.verdict).not.toBe('CLEAN');
    expectItem(doc.items, { category: 'http-route', attrs: { path: '/ok' } });
    const all = JSON.stringify(r);
    expect(all).not.toContain('SECRET_SOURCE_LINE_XYZ');
    expect(all).not.toMatch(/expected|unexpected|identifier/i);
    expect(r.stderr?.join('\n')).toContain('src/bad.js');
    const cli = await run([dir]);
    expect(cli.exitCode).toBe(2);
    expect(cli.stdout).not.toContain('SECRET_SOURCE_LINE_XYZ');
    expect(cli.stderr.startsWith('nexus: ')).toBe(true);
  });

  it('an invalid package.json exits 2 with the fixed message and echoes nothing', async () => {
    const dir = makeDir({ 'package.json': '{ "name": "SECRET_PKG_TEXT", ' });
    const r = runInventory({ dir });
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toEqual(['package.json is not valid JSON']);
    expect(r.stdout).toBeUndefined();
    const cli = await run([dir]);
    expect(cli.exitCode).toBe(2);
    expect(cli.stderr).toBe('nexus: package.json is not valid JSON\n');
    for (const bad of ['[]', 'null', '"x"', '42']) expect(runInventory({ dir: makeDir({ 'package.json': bad }) }).exitCode).toBe(2);
  });

  it('empty directory, no package.json and workspaces (SPEC 1.9)', async () => {
    const empty = makeDir({}, { pkg: false });
    const r = runInventory({ dir: empty });
    const doc = r.stdout as ReturnType<typeof docOf>;
    expect(r.exitCode).toBe(0);
    expect([doc.service.kind, doc.service.packageName, doc.verdict, doc.coverage.files.total]).toEqual(['unknown', null, 'CLEAN', 0]);
    expect(r.stderr).toEqual(['no package.json']);
    const ws = makeDir({}, { pkg: { name: 'mono', workspaces: ['packages/*'] } });
    expect(runInventory({ dir: ws }).stderr).toEqual(['workspaces present: run inventory per package']);
    const cli = await run([empty]);
    expect(cli.stderr).toBe('nexus: no package.json\n');
    const quiet = await run([empty, '--quiet']);
    expect(quiet.stderr).toBe('');
  });
});

describe('exclusions and determinism (F1-A44, F1-A47)', () => {
  const route = "const express = require('express'); const app = express(); app.get('/t', h);\n";

  it('F1-A47 test files are excluded by default; --include-tests includes them', () => {
    const dir = makeDir({ 'src/a.js': route.replace('/t', '/a'), 'src/a.test.js': route, 'test/b.js': route.replace('/t', '/b'), '__tests__/c.js': route.replace('/t', '/c'), 'src/x.spec.ts': route.replace('/t', '/s') });
    const base = docOf(dir);
    expect(find(base.items, { category: 'http-route' }).map((i) => attrsOf(i).path)).toEqual(['/a']);
    expect(base.coverage.files.total).toBe(1);
    const withTests = docOf(dir, { includeTests: true });
    expect(find(withTests.items, { category: 'http-route' }).map((i) => `${i.file} ${attrsOf(i).path}`)).toEqual(['__tests__/c.js /c', 'src/a.js /a', 'src/a.test.js /t', 'src/x.spec.ts /s', 'test/b.js /b']);
  });

  it('examples, fixtures, dist, build, coverage and node_modules are never scanned, even with --include-tests', () => {
    const dir = makeDir({ 'src/a.js': 'const a = 1;\n', 'examples/e.js': route, 'example/e.js': route, 'fixtures/f.js': route, 'dist/d.js': route, 'build/b.js': route, 'coverage/c.js': route, 'node_modules/m/i.js': route, 'x.d.ts': 'export {}\n' });
    for (const includeTests of [false, true]) {
      const doc = docOf(dir, { includeTests });
      expect(find(doc.items, { category: 'http-route' })).toEqual([]);
      expect(doc.coverage.files.total).toBe(1);
    }
  });

  it('F1-A44 two runs give identical bytes (all formats) and the output does not depend on file creation order', async () => {
    const a = makeDir({ 'b.js': "process.env.B;\n", 'a.js': "process.env.A;\n" });
    const b = makeDir({ 'a.js': "process.env.A;\n", 'b.js': "process.env.B;\n" });
    for (const format of ['json', 'jsonl', 'csv']) {
      const first = await run([a, '--format', format]);
      expect(first.stdout).toBe((await run([a, '--format', format])).stdout);
      expect(first.stdout).toBe((await run([b, '--format', format])).stdout);
    }
  });

  it('.mjs, .cjs, .mts, .cts, .jsx and .tsx files are scanned', () => {
    const files: Record<string, string> = {};
    for (const ext of ['mjs', 'cjs', 'mts', 'cts', 'jsx', 'tsx', 'ts']) files[`src/f.${ext}`] = `process.env.E_${ext.toUpperCase()};\n`;
    const doc = docOf(makeDir(files));
    expect(doc.summary.envVarNames).toEqual(['E_CJS', 'E_CTS', 'E_JSX', 'E_MJS', 'E_MTS', 'E_TS', 'E_TSX']);
  });

  it('a second run on the same directory does not change it (read-only)', () => {
    const svc = makeServiceCopy('secret-seed-service');
    const before = snapshotTree(svc);
    runInventory({ dir: svc });
    expect(treeChangesSince(before, svc)).toEqual([]);
    expect(readdirSync(svc).sort()).toContain('.env');
  });
});

describe('--help and registration', () => {
  it('names every flag of the SPEC contract', async () => {
    const r = await run(['--help']);
    expect(r.exitCode).toBe(0);
    for (const flag of ['--format', '--out', '--category', '--kind', '--literals', '--include-tests', '--fail-on', '--audit-log', '--quiet']) expect(r.stdout).toContain(flag);
  });

  it('fills the audit summary with filesScanned', async () => {
    const r = await run([fixturePath('express-service')]);
    expect(r.summary.filesScanned).toBe(2);
  });

  it('the unfiltered document equals the union of the per-category documents', () => {
    const all = fixtureDocument('kafka-cron-service');
    const parts = CATEGORIES.flatMap((c) => docOf(fixturePath('kafka-cron-service'), { category: [c] }).items);
    expect(parts.map((i) => `${i.category} ${i.file}:${i.line}`)).toEqual(all.items.map((i) => `${i.category} ${i.file}:${i.line}`));
  });
});
