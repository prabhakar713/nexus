import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { sha256Hex } from '../src/core/canonical.js';
import { verifyChain } from '../src/core/hashchain.js';
import vitestConfig from '../vitest.config.js';
import {
  FIXTURES_ROOT, FLEET_JSON_SHA256, JOURNAL_HEAD, LEDGER_HEADS, REPO_ROOT, SEEDS, FAKE_ENV_VALUE_DO_NOT_READ, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FAKE_TOKEN_DO_NOT_READ,
  copyFixture, fixturePath, listFixtures, makeServiceCopy, materialize, readFixture, walkFiles,
} from './phase3-helpers.js';

// T40 (draft T27): the imported fixtures are intact, safe to keep in the repository, and invisible to vitest.
const files = walkFiles(FIXTURES_ROOT);

describe('fixtures/phase3 is complete and safe (RISKS R-16)', () => {
  it('has the 17 fixture folders of the Phase 3 SPEC', () => {
    expect(listFixtures()).toEqual([
      'claude', 'dynamic-unproven', 'evidence-sample', 'express-service', 'fastify-service', 'fleet', 'inconclusive-only', 'kafka-cron-service', 'koa-hapi-service',
      'leap', 'lib-package', 'memory-store', 'minimal-clean', 'nest-service', 'node14-lockfile-v1', 'secret-seed-service', 'selftest',
    ].sort());
  });
  it('every fixture folder has an EXPECTED.md', () => {
    for (const f of listFixtures()) expect(existsSync(fixturePath(f, 'EXPECTED.md')) || existsSync(fixturePath(f, f + '-evidence', 'EXPECTED.md')), f).toBe(true);
  });
  it('no file is named .npmrc, .env or .env.*, and the two stand-ins exist', () => {
    const bad = files.filter((f) => { const b = path.posix.basename(f); return b === '.npmrc' || b === '.env' || b.startsWith('.env.'); });
    expect(bad).toEqual([]);
    expect(existsSync(fixturePath('node14-lockfile-v1', 'npmrc.fixture'))).toBe(true);
    expect(existsSync(fixturePath('secret-seed-service', 'env.fixture'))).toBe(true);
  });
  it('the only dotfile is .gitattributes with `* -text`', () => {
    expect(files.filter((f) => path.posix.basename(f).startsWith('.'))).toEqual(['.gitattributes']);
    expect(readFixture('.gitattributes')).toBe('* -text\n');
  });
  it('no fixture file name matches a vitest include glob (*.test.* or *.spec.*), and the vitest config excludes the folder as well', () => {
    expect(files.filter((f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f))).toEqual([]);
    expect(JSON.stringify((vitestConfig as { test?: { exclude?: string[] } }).test?.exclude)).toContain('fixtures/phase3/**');
  });
  it('the macOS-only author tools were not imported', () => {
    expect(files.filter((f) => f.endsWith('.jxa.js'))).toEqual([]);
  });
  it('package.json files do not make npm treat a fixture as a workspace of the repository', () => {
    const root = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { workspaces?: unknown };
    expect(root.workspaces).toBeUndefined();
    for (const f of files.filter((x) => x.endsWith('/package.json') || x === 'package.json')) {
      const pkg = JSON.parse(readFixture(...f.split('/'))) as { private?: boolean; name?: string; description?: string; workspaces?: unknown };
      expect(pkg.workspaces, f).toBeUndefined();
      expect(pkg.private, f).toBe(true);
      expect(pkg.name, f).toMatch(/^(synthetic-|@synthetic\/)/);
    }
  });
  it('every .json fixture parses; every .jsonl line parses', () => {
    for (const f of files) {
      const text = readFixture(...f.split('/'));
      if (f.endsWith('.json')) expect(() => JSON.parse(text), f).not.toThrow();
      if (f.endsWith('.jsonl')) for (const l of text.split('\n').filter(Boolean)) expect(() => JSON.parse(l), f).not.toThrow();
    }
  });
  it('line endings are LF everywhere (no CRLF was introduced by the copy) and no file has a BOM', () => {
    for (const f of files) {
      const buf = readFileSync(fixturePath(...f.split('/')));
      expect(buf.includes(Buffer.from('\r')), f).toBe(false);
      expect(buf.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), f).toBe(false);
    }
  });
  it('the seed strings appear only in the expected places', () => {
    const allowed = new Set([
      'secret-seed-service/src/app.js', 'secret-seed-service/env.fixture', 'node14-lockfile-v1/npmrc.fixture',
    ]);
    const hits: string[] = [];
    for (const f of files) {
      const text = readFixture(...f.split('/'));
      if (SEEDS.some((s) => text.includes(s)) && !allowed.has(f) && !f.endsWith('.md')) hits.push(f);
    }
    expect(hits).toEqual([]);
    expect(readFixture('secret-seed-service', 'src', 'app.js')).toContain(FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E);
    expect(readFixture('secret-seed-service', 'env.fixture')).toContain(FAKE_ENV_VALUE_DO_NOT_READ);
    expect(readFixture('node14-lockfile-v1', 'npmrc.fixture')).toContain(FAKE_TOKEN_DO_NOT_READ);
    // the seed in the source file appears in 7 places (README table)
    expect(readFixture('secret-seed-service', 'src', 'app.js').split(FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E).length - 1).toBe(7);
  });
  it('the EXPECTED.md files do not point at the old hidden names as real files', () => {
    expect(readFixture('secret-seed-service', 'EXPECTED.md')).toContain('env.fixture');
    expect(readFixture('node14-lockfile-v1', 'EXPECTED.md')).toContain('npmrc.fixture');
  });
});

describe('fixtures/phase3: the machine-checked values', () => {
  it('sha256 of fleet/fleet.json equals the value recorded in the ledger (so the file is byte-identical)', () => {
    expect(sha256Hex(readFileSync(fixturePath('fleet', 'fleet.json')))).toBe(FLEET_JSON_SHA256);
    const first = JSON.parse(readFixture('fleet', 'ledger.sample.jsonl').split('\n')[0]!) as { data: { fleetJsonSha256: string } };
    expect(first.data.fleetJsonSha256).toBe(FLEET_JSON_SHA256);
  });
  it('the ledger sample and the memory journal verify with the documented heads', () => {
    const l = verifyChain(readFixture('fleet', 'ledger.sample.jsonl'));
    expect([l.ok, l.entries, l.head]).toEqual([true, 19, LEDGER_HEADS[19]]);
    const j = verifyChain(readFixture('memory-store', 'journal.jsonl'));
    expect([j.ok, j.entries, j.head]).toEqual([true, 7, JOURNAL_HEAD]);
  });
  it('the heads appear in the EXPECTED.md files', () => {
    const fleet = readFixture('fleet', 'EXPECTED.md');
    for (const h of Object.values(LEDGER_HEADS)) expect(fleet).toContain(h);
    expect(readFixture('memory-store', 'EXPECTED.md')).toContain(JOURNAL_HEAD.slice(0, 8));
  });
  it('the hash-chained files end with exactly one newline and have no trailing spaces', () => {
    for (const f of [['fleet', 'ledger.sample.jsonl'], ['memory-store', 'journal.jsonl']] as const) {
      const t = readFixture(...f);
      expect(t.endsWith('\n') && !t.endsWith('\n\n')).toBe(true);
      expect(/ \n/.test(t)).toBe(false);
    }
  });
  it('the 28 Claude guard vectors are present', () => {
    const v = JSON.parse(readFixture('claude', 'guard-vectors.json')) as { cases: unknown[] };
    expect(v.cases).toHaveLength(28);
  });
});

describe('copy helpers', () => {
  it('copyFixture copies a folder (nested names allowed) to a temp dir and never touches the source', () => {
    const before = statSync(fixturePath('fleet', 'ledger.sample.jsonl')).mtimeMs;
    const dir = copyFixture('fleet');
    expect(walkFiles(dir)).toEqual(walkFiles(fixturePath('fleet')));
    expect(path.basename(dir)).toBe('fleet');
    expect(readFileSync(path.join(dir, 'ledger.sample.jsonl'))).toEqual(readFileSync(fixturePath('fleet', 'ledger.sample.jsonl')));
    expect(copyFixture('evidence-sample/express-service-evidence').endsWith('express-service-evidence')).toBe(true);
    expect(statSync(fixturePath('fleet', 'ledger.sample.jsonl')).mtimeMs).toBe(before);
    expect(existsSync(path.join(dir, '.npmrc'))).toBe(false);
  });
  it('materialize makes .env and .npmrc from the *.fixture files (and only in the copy)', () => {
    const seed = copyFixture('secret-seed-service');
    expect(materialize(seed)).toEqual(['.env']);
    expect(readFileSync(path.join(seed, '.env'), 'utf8')).toBe(readFixture('secret-seed-service', 'env.fixture'));
    const lock = makeServiceCopy('node14-lockfile-v1');
    expect(readFileSync(path.join(lock, '.npmrc'), 'utf8')).toBe(readFixture('node14-lockfile-v1', 'npmrc.fixture'));
    expect(existsSync(fixturePath('secret-seed-service', '.env'))).toBe(false);
    expect(existsSync(fixturePath('node14-lockfile-v1', '.npmrc'))).toBe(false);
    expect(materialize(copyFixture('minimal-clean'))).toEqual([]);
  });
  it('copyFixture with dirName (spaces, non-ASCII) and an unknown fixture', () => {
    expect(path.basename(copyFixture('minimal-clean', { dirName: 'my service \u00e9' }))).toBe('my service \u00e9');
    expect(() => copyFixture('no-such-fixture')).toThrow(/unknown fixture/);
  });
});
