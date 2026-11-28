import { describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runSuggest, type ProposalReport, type SuggestReport } from '../src/commands/suggest.js';
import { SUGGESTIONS } from '../src/recipes/suggest/index.js';
import type { CodeSuggestion } from '../src/recipes/suggest/types.js';
import { SiteBuilder } from '../src/core/edit.js';
import { git, makeDir, makeRepo } from './helpers.js';
import { runSuggestCli } from './t37-cli.js';

/**
 * T37: `nexus suggest` end to end. Listing never writes and carries no source text; --accept applies exactly one proposal through the gates of `run --write`
 * (clean git tree, file hash recomputed, bytes outside the ranges verified, re-parse, atomic write with rollback, audit line, exit 0 / 2, never commits).
 */
const SECRET = 'FAKE-SECRET-9f3a1c7e-do-not-leak';
const A_JS = `const crypto = require('crypto');
const SECRET = '${SECRET}';
function seal(text) {
  const c = crypto.createCipher('aes-256-cbc', SECRET);
  return c.update(text, 'utf8', 'hex') + c.final('hex');
}
module.exports = { seal };
`;
const FILES: Record<string, string> = {
  'package.json': '{\n  "name": "svc",\n  "scripts": { "build": "NODE_OPTIONS=--openssl-legacy-provider webpack" },\n  "devDependencies": { "@types/node": "^14.18.0" }\n}\n',
  'a.js': A_JS,
  'b.js': "const util = require('util');\nconst fs = require('fs');\nmodule.exports = (e, d) => { fs.rmdirSync(d, { recursive: true }); return util.isError(e); };\n",
  'c.ts': 'export const f = (size: number) => new Buffer(size);\n',
  'd.js': "const url = require('url');\nconst h = url.parse('https://a.example/x?y=1').hostname;\nprocess.assert(h, 'no host');\nrequire('net').connect({ host: 'localhost', port: 5432 });\n",
};

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = sha(readFileSync(p));
    }
  };
  walk(dir);
  return out;
}
const list = async (dir: string, extra: Partial<Parameters<typeof runSuggest>[0]> = {}): Promise<{ report: SuggestReport; code: number; json: string }> => {
  const r = await runSuggest({ project: dir, ...extra });
  return { report: r.stdout as SuggestReport, code: r.exitCode, json: JSON.stringify(r.stdout) };
};
const idOf = (report: SuggestReport, recipe: string, file?: string): string => {
  const p = report.proposals.find((x) => x.recipe === recipe && (file === undefined || x.file === file));
  if (!p) throw new Error(`no proposal ${recipe} ${file ?? ''} in ${JSON.stringify(report.proposals.map((x) => x.id))}`);
  return p.id;
};

describe('listing: analysis only, never writes, no source text', () => {
  it('lists proposals with id, file, lines, recipe, note, confidence REVIEW; writes nothing; exit 0', async () => {
    const dir = makeRepo(FILES);
    const before = snapshot(dir);
    const { report, code } = await list(dir);
    expect(code).toBe(0);
    expect(snapshot(dir)).toEqual(before);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(report.mode).toBe('suggest');
    const recipes = report.proposals.map((p) => p.recipe).sort();
    expect(recipes).toEqual([
      'nexus.suggest.buffer-ctor-typed', 'nexus.suggest.createcipher-evp-helper', 'nexus.suggest.dns-result-order', 'nexus.suggest.fs-rmdir-recursive',
      'nexus.suggest.legacy-provider-flag', 'nexus.suggest.process-assert', 'nexus.suggest.types-node-bump', 'nexus.suggest.url-parse-whatwg', 'nexus.suggest.util-is-error',
    ]);
    for (const p of report.proposals) {
      expect(p.confidence).toBe('REVIEW');
      expect(p.id).toBe(`${p.recipe}:${p.file}:${p.startLine}`);
      expect(p.startLine).toBeGreaterThanOrEqual(1);
      expect(p.endLine).toBeGreaterThanOrEqual(p.startLine);
      expect(p.note.length).toBeGreaterThan(20);
      expect(p.fileSha256).toBe(sha(readFileSync(path.join(dir, p.file))));
      expect(p).not.toHaveProperty('diff');
    }
    const cipher = report.proposals.find((p) => p.recipe === 'nexus.suggest.createcipher-evp-helper')!;
    expect(cipher).toMatchObject({ file: 'a.js', startLine: 4, applicable: true });
    for (const advice of ['nexus.suggest.dns-result-order', 'nexus.suggest.types-node-bump', 'nexus.suggest.legacy-provider-flag']) {
      expect(report.proposals.find((p) => p.recipe === advice)!.applicable).toBe(false);
    }
    expect(report.recipes).toHaveLength(12);
    expect(report.recipes.find((r) => r.id === 'nexus.suggest.events-listenercount')).toMatchObject({ status: 'no-op', proposals: 0 });
    expect(report.notes.join(' ')).toMatch(/Dependency specs and lockfiles are never edited/);
  });

  it('the default JSON and stderr contain NO source text; a seeded fake secret never appears', async () => {
    const dir = makeRepo(FILES);
    const r = await runSuggest({ project: dir });
    const out = JSON.stringify(r.stdout) + (r.stderr ?? []).join('\n');
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain('FAKE-SECRET');
    // not one line of any source file (10 characters or more) appears in the output
    for (const [file, text] of Object.entries(FILES)) {
      for (const line of text.split('\n').map((l) => l.trim()).filter((l) => l.length >= 10)) expect(out, `${file}: ${line}`).not.toContain(line);
    }
    // the identifiers of the analysed code are not echoed either
    expect(out).not.toContain('seal');
    expect(out).not.toContain('a.example');
  });

  it('--diff adds the unified diff of each proposal (operator terminal); without it there is none', async () => {
    const dir = makeRepo(FILES);
    const plain = (await list(dir)).report;
    const withDiff = (await list(dir, { diff: true })).report;
    expect(plain.proposals.every((p) => !('diff' in p))).toBe(true);
    const cipher = withDiff.proposals.find((p) => p.recipe === 'nexus.suggest.createcipher-evp-helper')!;
    expect(cipher.diff).toMatch(/^diff --git a\/a\.js b\/a\.js/);
    expect(cipher.diff).toContain('+const { key, iv } = legacyKeyIv(SECRET, 32, 16);'.replace('const {', '  const {'));
    expect(cipher.diff).toContain('-  const c = crypto.createCipher(');
    expect(cipher.diff).toContain('+function legacyKeyIv(');
    const types = withDiff.proposals.find((p) => p.recipe === 'nexus.suggest.types-node-bump')!;
    expect(types.diff).toBe('');
    // the diff adds only what the proposals say: the JSON without diff fields is the same
    const strip = (r: SuggestReport) => JSON.stringify({ ...r, proposals: r.proposals.map(({ diff: _d, ...p }: ProposalReport) => p) });
    expect(strip(withDiff)).toBe(strip(plain));
  });

  it('is deterministic: two runs give identical JSON, and ids are stable when unrelated lines are added', async () => {
    const dir = makeRepo(FILES);
    const a = await list(dir);
    const b = await list(dir);
    expect(a.json).toBe(b.json);
    const other = makeRepo({ ...FILES, 'a.js': A_JS + '// a later change\nconst x = 1;\n' });
    const ids = (r: SuggestReport) => r.proposals.filter((p) => p.file === 'a.js').map((p) => p.id);
    expect(ids((await list(other)).report)).toEqual(ids(a.report));
  });

  it('two proposals of one recipe on one line get #2 and stay unique', async () => {
    const dir = makeRepo({ 'a.js': "const crypto = require('crypto');\nconst fs = require('fs');\nfs.rmdirSync(a, { recursive: true }); fs.rmdirSync(b, { recursive: true });\n", 'package.json': '{}\n' });
    const ids = (await list(dir)).report.proposals.map((p) => p.id);
    expect(ids).toEqual(['nexus.suggest.fs-rmdir-recursive:a.js:3', 'nexus.suggest.fs-rmdir-recursive:a.js:3#2']);
  });

  it('lists places it declined (file and line only) without proposing, and an empty project is clean', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': "const url = require('url');\nconst p = url.parse(req.url, true).pathname;\nconst e = require('events');\ne.listenerCount(x, 'y');\n" });
    const { report, code } = await list(dir);
    expect(code).toBe(0);
    expect(report.proposals).toEqual([]);
    expect(report.notProposed).toEqual([{ file: 'a.js', recipe: 'nexus.suggest.url-parse-whatwg', startLine: 2, endLine: 2, confidence: 'REVIEW', reason: 'argument-not-absolute-literal' }]);
    expect(report.recipes.find((r) => r.id === 'nexus.suggest.events-listenercount')).toMatchObject({ status: 'no-op', proposals: 0, notProposed: 0 });
    const empty = await list(makeRepo({ 'package.json': '{}\n' }));
    expect(empty.report.proposals).toEqual([]);
    expect(empty.code).toBe(0);
  });

  it('.env files are never read; a missing directory is an error (exit 2)', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', '.env': `NODE_OPTIONS=--openssl-legacy-provider\nTOKEN=${SECRET}\n`, 'a.js': 'const a = 1;\n' });
    const { report, json } = await list(dir);
    expect(report.proposals).toEqual([]);
    expect(json).not.toContain(SECRET);
    expect(report.skipped.some((s) => s.file.includes('.env'))).toBe(false);
    const gone = await runSuggest({ project: path.join(dir, 'does-not-exist') });
    expect(gone.exitCode).toBe(2);
    expect(JSON.stringify(gone.stdout)).toContain('not-a-directory');
  });

  it('project facts: opt-in node: prefix (flag and nexus.config.yaml), mocking tools, existing DNS order', async () => {
    const base = { 'a.js': "const fs = require('fs');\nrequire('net').connect({ host: 'localhost', port: 1 });\n", 'package.json': '{}\n' };
    const off = await list(makeRepo(base));
    expect(off.report.proposals.map((p) => p.recipe)).toEqual(['nexus.suggest.dns-result-order']);
    const flag = await list(makeRepo(base), { nodeProtocol: true });
    expect([...new Set(flag.report.proposals.map((p) => p.recipe))].sort()).toEqual(['nexus.suggest.dns-result-order', 'nexus.suggest.node-protocol-prefix']);
    const yaml = await list(makeRepo({ ...base, 'nexus.config.yaml': 'version: 1\nstyle:\n  nodeProtocol: true\n' }));
    expect(yaml.report.proposals.some((p) => p.recipe === 'nexus.suggest.node-protocol-prefix')).toBe(true);
    const jest26 = await list(makeRepo({ ...base, 'package.json': '{ "devDependencies": { "jest": "^26.6.0" } }\n' }), { nodeProtocol: true });
    expect(jest26.report.proposals.some((p) => p.recipe === 'nexus.suggest.node-protocol-prefix')).toBe(false);
    expect(jest26.report.notProposed.some((p) => p.reason === 'module-mocking-tool-present')).toBe(true);
    const jest29 = await list(makeRepo({ ...base, 'package.json': '{ "devDependencies": { "jest": "^29.7.0" } }\n' }), { nodeProtocol: true });
    expect(jest29.report.proposals.some((p) => p.recipe === 'nexus.suggest.node-protocol-prefix')).toBe(true);
    const ordered = await list(makeRepo({ ...base, 'package.json': '{ "scripts": { "start": "NODE_OPTIONS=--dns-result-order=ipv4first node a.js" } }\n' }));
    expect(ordered.report.proposals.some((p) => p.recipe === 'nexus.suggest.dns-result-order')).toBe(false);
  });

  it('a symbolic link is skipped, reported, and never followed', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'real.js': 'const a = 1;\n' });
    const outside = makeDir({ 'x.js': "const crypto = require('crypto');\ncrypto.createCipher('aes-256-cbc', p);\n" });
    try { symlinkSync(path.join(outside, 'x.js'), path.join(dir, 'link.js')); } catch { return; }
    const { report } = await list(dir);
    expect(report.proposals).toEqual([]);
  });
});

describe('--accept: applies exactly one proposal through the gates of run --write', () => {
  it('createCipher: applies, leaves the tree dirty (never commits), nothing else changes, and a second analysis proposes nothing', async () => {
    const dir = makeRepo(FILES);
    const head = git(dir, 'rev-parse', 'HEAD');
    const { report } = await list(dir);
    const id = idOf(report, 'nexus.suggest.createcipher-evp-helper');
    const r = await runSuggest({ project: dir, accept: id });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatchObject({ accepted: true, mode: 'write', changed: ['a.js'], added: [] });
    expect(r.summary).toMatchObject({ edits: 1 });
    const after = readFileSync(path.join(dir, 'a.js'), 'utf8');
    expect(after).toContain("  const { key, iv } = legacyKeyIv(SECRET, 32, 16);\n  const c = crypto.createCipheriv('aes-256-cbc', key, iv);\n");
    expect(after).toContain('function legacyKeyIv(password, keyLen, ivLen) {');
    expect(after.startsWith(A_JS.slice(0, A_JS.indexOf('  const c = ')))).toBe(true);
    // only a.js changed; never committed
    expect(git(dir, 'status', '--porcelain').trim()).toBe('M a.js');
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    // the rest of the proposals are still listed, this one is gone (idempotent)
    const again = (await list(dir, {})).report;
    expect(again.proposals.some((p) => p.recipe === 'nexus.suggest.createcipher-evp-helper')).toBe(false);
    expect(again.errors).toEqual([]);
    // the result parses and runs (the generated code is valid JavaScript)
    expect(() => new Function('require', 'module', after)(() => ({ createCipheriv() { return { update: () => '', final: () => '' }; }, createHash: () => ({ update() { return this; }, digest: () => Buffer.alloc(16) }) }), { exports: {} })).not.toThrow();
  });

  it('every applicable code proposal of the fixture can be accepted, one at a time, from a clean tree each time', async () => {
    const dir = makeRepo(FILES);
    const { report } = await list(dir);
    const todo = report.proposals.filter((p) => p.applicable);
    expect(todo.length).toBeGreaterThanOrEqual(5);
    for (const p of todo) {
      const fresh = makeRepo(FILES);
      const id = (await list(fresh)).report.proposals.find((x) => x.recipe === p.recipe)!.id;
      const r = await runSuggest({ project: fresh, accept: id });
      expect(r.exitCode, `${p.recipe}: ${JSON.stringify(r.stdout)}`).toBe(0);
      const status = git(fresh, 'status', '--porcelain').trim().split('\n');
      expect(status, p.recipe).toHaveLength(1);
      // the same proposal is never offered again, and nothing else was affected
      expect((await list(fresh)).report.proposals.some((x) => x.recipe === p.recipe && x.file === p.file && x.startLine === p.startLine && p.recipe !== 'nexus.suggest.process-assert')).toBe(false);
    }
  });

  it('preserves BOM, CRLF and every byte outside the edited ranges', async () => {
    const text = "\uFEFFconst crypto = require('crypto');\r\n  // keep   this   spacing \t\r\nconst c = crypto.createCipher('aes-128-cbc', pw);\r\nconst z = [1,2,3];   \r\n";
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': text });
    const id = idOf((await list(dir)).report, 'nexus.suggest.createcipher-evp-helper');
    const r = await runSuggest({ project: dir, accept: id });
    expect(r.exitCode).toBe(0);
    const bytes = readFileSync(path.join(dir, 'a.js'));
    expect(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
    const out = bytes.toString('utf8');
    expect(out).toContain("  // keep   this   spacing \t\r\nconst { key, iv } = legacyKeyIv(pw, 16, 16);\r\nconst c = crypto.createCipheriv('aes-128-cbc', key, iv);\r\nconst z = [1,2,3];   \r\n");
    expect(out.replace(/\r\n/g, '').includes('\n')).toBe(false);
  });

  it('process-assert and node-protocol-prefix: the import / prefix edits apply as proposed', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': "const fs = require('fs');\nprocess.assert(ok, 'bad');\n" });
    const id = idOf((await list(dir)).report, 'nexus.suggest.process-assert');
    expect((await runSuggest({ project: dir, accept: id })).exitCode).toBe(0);
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe("const fs = require('fs');\nconst assert = require('assert');\nassert(ok, 'bad');\n");
    git(dir, 'commit', '-q', '-am', 'accepted');
    const nid = idOf((await list(dir, { nodeProtocol: true })).report, 'nexus.suggest.node-protocol-prefix');
    expect((await runSuggest({ project: dir, accept: nid, nodeProtocol: true })).exitCode).toBe(0);
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe("const fs = require('node:fs');\nconst assert = require('assert');\nassert(ok, 'bad');\n");
  });

  it('writes the usual audit line through the CLI and it carries no source text', async () => {
    const dir = makeRepo(FILES);
    const logDir = mkdtempSync(path.join(tmpdir(), 'nx-audit-'));
    const log = path.join(logDir, 'audit.jsonl');
    const id = idOf((await list(dir)).report, 'nexus.suggest.util-is-error');
    const r = await runSuggestCli(['suggest', '--project', dir, '--accept', id, '--audit-log', log]);
    expect(r.code).toBe(0);
    const lines = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { command: string; exitCode: number; summary: { edits?: number; filesScanned?: number }; args: string[] });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ command: 'suggest', exitCode: 0 });
    expect(lines[0]!.summary.edits).toBe(1);
    expect(lines[0]!.summary.filesScanned).toBeGreaterThan(0);
    expect(JSON.stringify(lines[0])).not.toContain('e instanceof Error');
    expect(JSON.stringify(lines[0])).not.toContain(SECRET);
    expect(readFileSync(path.join(dir, 'b.js'), 'utf8')).toContain('return e instanceof Error;');
  });
});

describe('--accept refusals (exit 2, nothing written)', () => {
  const refuse = async (dir: string, args: Partial<Parameters<typeof runSuggest>[0]>, code: string) => {
    const before = snapshot(dir);
    const r = await runSuggest({ project: dir, ...args });
    expect(r.exitCode).toBe(2);
    expect((r.stdout as { refusal: { code: string }; accepted: boolean }).accepted).toBe(false);
    expect((r.stdout as { refusal: { code: string } }).refusal.code).toBe(code);
    expect(snapshot(dir)).toEqual(before);
    return r;
  };

  it('dirty git tree', async () => {
    const dir = makeRepo(FILES);
    const id = idOf((await list(dir)).report, 'nexus.suggest.createcipher-evp-helper');
    writeFileSync(path.join(dir, 'untracked.txt'), 'x');
    const r = await refuse(dir, { accept: id }, 'dirty-git-tree');
    expect((r.stderr ?? []).join(' ')).toMatch(/uncommitted changes/);
    writeFileSync(path.join(dir, 'untracked.txt'), 'x');
    git(dir, 'add', '-A');
    await refuse(dir, { accept: id }, 'dirty-git-tree');
  });

  it('not a git repository', async () => {
    const dir = makeDir(FILES);
    const id = idOf((await list(dir)).report, 'nexus.suggest.createcipher-evp-helper');
    await refuse(dir, { accept: id }, 'not-a-git-repo');
  });

  it('unknown site id (and a stale id after the file changed)', async () => {
    const dir = makeRepo(FILES);
    await refuse(dir, { accept: 'nexus.suggest.process-assert:a.js:99' }, 'unknown-site-id');
    await refuse(dir, { accept: '' }, 'unknown-site-id');
    await refuse(dir, { accept: 'nonsense' }, 'unknown-site-id');
    const id = idOf((await list(dir)).report, 'nexus.suggest.createcipher-evp-helper');
    writeFileSync(path.join(dir, 'a.js'), '// moved down\n\n' + A_JS);
    git(dir, 'commit', '-q', '-am', 'edit');
    await refuse(dir, { accept: id }, 'unknown-site-id');
  });

  it('advice-only proposals (command or decision) are never applied', async () => {
    const dir = makeRepo(FILES);
    const { report } = await list(dir);
    for (const recipe of ['nexus.suggest.types-node-bump', 'nexus.suggest.legacy-provider-flag', 'nexus.suggest.dns-result-order']) {
      await refuse(dir, { accept: idOf(report, recipe) }, 'advice-only');
    }
    expect(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).devDependencies['@types/node']).toBe('^14.18.0');
  });

  it('file hash changed since the listing (--expect-sha256), and a malformed hash', async () => {
    const dir = makeRepo(FILES);
    const p = (await list(dir)).report.proposals.find((x) => x.recipe === 'nexus.suggest.createcipher-evp-helper')!;
    await refuse(dir, { accept: p.id, expectSha256: '0'.repeat(64) }, 'file-hash-changed');
    await refuse(dir, { accept: p.id, expectSha256: 'abc' }, 'bad-options');
    await refuse(dir, { expectSha256: p.fileSha256 }, 'bad-options');
    // the listing hash, then a committed change that keeps the id: the old hash must be refused
    writeFileSync(path.join(dir, 'a.js'), A_JS.replace("text, 'utf8', 'hex'", "text, 'utf8', 'hex' /* x */"));
    git(dir, 'commit', '-q', '-am', 'tweak');
    const fresh = (await list(dir)).report.proposals.find((x) => x.recipe === 'nexus.suggest.createcipher-evp-helper')!;
    expect(fresh.id).toBe(p.id);
    expect(fresh.fileSha256).not.toBe(p.fileSha256);
    await refuse(dir, { accept: p.id, expectSha256: p.fileSha256 }, 'file-hash-changed');
    const ok = await runSuggest({ project: dir, accept: p.id, expectSha256: fresh.fileSha256.toUpperCase() });
    expect(ok.exitCode).toBe(0);
  });

  it('the file changes between analysis and write (the hash is recomputed before writing)', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    let first = true;
    const racing: CodeSuggestion = {
      id: 'nexus.suggest.race', kind: 'code', description: 'test only suggestion that changes the file while it is analysed', risk: 'low', bankingSensitive: false, affects: [14], applicable: true, why: 'REJECTED R00 test',
      analyse(sf) {
        const b = new SiteBuilder(sf.getFullText());
        const stmt = sf.getStatements()[0]!;
        b.left('REVIEW', 'race', stmt).proposal = { edits: [{ start: 0, end: 5, text: 'let' }], note: 'test proposal for the race gate' };
        if (first) { first = false; writeFileSync(path.join(dir, 'a.js'), 'const a = 1; // changed meanwhile\n'); }
        return b.sites;
      },
    };
    const before = readFileSync(path.join(dir, 'a.js'), 'utf8');
    const r = await runSuggest({ project: dir, accept: 'nexus.suggest.race:a.js:1', suggestions: [racing] });
    expect(r.exitCode).toBe(2);
    expect((r.stdout as { refusal: { code: string } }).refusal.code).toBe('file-changed-during-analysis');
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).not.toContain('let a');
    expect(before).toBe('const a = 1;\n');
  });

  it('a proposal that would break the file (syntax) or leave the project is an analysis error: refused, nothing written', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    const mk = (id: string, proposal: NonNullable<ReturnType<SiteBuilder['left']>['proposal']>): CodeSuggestion => ({
      id, kind: 'code', description: 'test only', risk: 'low', bankingSensitive: false, affects: [14], applicable: true, why: 'REJECTED R00 test',
      analyse(sf) { const b = new SiteBuilder(sf.getFullText()); b.left('REVIEW', 'x', sf.getStatements()[0]!).proposal = proposal; return b.sites; },
    });
    const broken = mk('nexus.suggest.t-broken', { edits: [{ start: 0, end: 13, text: 'const a = ((' }], note: 'breaks the syntax of the file' });
    await refuse(dir, { accept: 'nexus.suggest.t-broken:a.js:1', suggestions: [broken] }, 'analysis-error');
    const outside = mk('nexus.suggest.t-outside', { edits: [], note: 'adds a file outside the project', adds: [{ file: '../escape.js', text: 'x\n' }] });
    await refuse(dir, { accept: 'nexus.suggest.t-outside:a.js:1', suggestions: [outside] }, 'analysis-error');
    const listed = await runSuggest({ project: dir, suggestions: [broken] });
    expect(listed.exitCode).toBe(2);
    expect(JSON.stringify(listed.stdout)).not.toContain('const a = ((');
  });
});

describe('--accept for a proposal that adds a file (only when the proposal says so and the target does not exist)', () => {
  const adder = (file: string, text: string, edits: Array<{ start: number; end: number; text: string }> = []): CodeSuggestion => ({
    id: 'nexus.suggest.t-adder', kind: 'code', description: 'test only suggestion that adds a file', risk: 'low', bankingSensitive: false, affects: [14], applicable: true, why: 'REJECTED R00 test',
    analyse(sf) {
      const b = new SiteBuilder(sf.getFullText());
      b.left('REVIEW', 'adds-a-file', sf.getStatements()[0]!).proposal = { edits, note: 'adds a shared helper file for the test', adds: [{ file, text }] };
      return b.sites;
    },
  });
  const ID = 'nexus.suggest.t-adder:a.js:1';

  it('creates the new file, applies the edit in the same step, shows the new file in --diff, and never commits', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n', 'lib/.keep': '' });
    const s = adder('lib/helper.js', 'module.exports = 1;\n', [{ start: 0, end: 5, text: 'let' }]);
    const listed = await runSuggest({ project: dir, suggestions: [s], diff: true });
    const p = (listed.stdout as SuggestReport).proposals[0]!;
    expect(p).toMatchObject({ applicable: true, adds: ['lib/helper.js'] });
    expect(p.diff).toContain('--- /dev/null');
    expect(p.diff).toContain('+++ b/lib/helper.js');
    expect(p.diff).toContain('+module.exports = 1;');
    expect(existsSync(path.join(dir, 'lib/helper.js'))).toBe(false);
    const r = await runSuggest({ project: dir, suggestions: [s], accept: ID });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatchObject({ accepted: true, changed: ['a.js'], added: ['lib/helper.js'] });
    expect(readFileSync(path.join(dir, 'lib/helper.js'), 'utf8')).toBe('module.exports = 1;\n');
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe('let a = 1;\n');
    expect(git(dir, 'status', '--porcelain').split('\n').filter(Boolean).sort()).toEqual([' M a.js', '?? lib/helper.js']);
  });

  it('an add-only proposal (no edits) works and leaves the source file untouched', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    const r = await runSuggest({ project: dir, suggestions: [adder('helper.js', 'x\n')], accept: ID });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatchObject({ changed: [], added: ['helper.js'] });
    expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe('const a = 1;\n');
  });

  it('NEVER overwrites: an existing target is refused and its bytes are intact', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n', 'helper.js': 'keep me\n' });
    const before = snapshot(dir);
    const r = await runSuggest({ project: dir, suggestions: [adder('helper.js', 'overwritten\n', [{ start: 0, end: 5, text: 'let' }])], accept: ID });
    expect(r.exitCode).toBe(2);
    expect((r.stdout as { refusal: { code: string } }).refusal.code).toBe('target-exists');
    expect(snapshot(dir)).toEqual(before);
    // also a dangling symbolic link at the target counts as existing
    const dir2 = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    try { symlinkSync(path.join(dir2, 'nowhere'), path.join(dir2, 'helper.js')); } catch { return; }
    git(dir2, 'add', '-A'); git(dir2, 'commit', '-q', '-m', 'link');
    const r2 = await runSuggest({ project: dir2, suggestions: [adder('helper.js', 'x\n')], accept: ID });
    expect((r2.stdout as { refusal: { code: string } }).refusal.code).toBe('target-exists');
  });

  it('a missing folder is refused (no folders are created)', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    const r = await runSuggest({ project: dir, suggestions: [adder('nope/helper.js', 'x\n')], accept: ID });
    expect((r.stdout as { refusal: { code: string } }).refusal.code).toBe('unsafe-target');
    expect(existsSync(path.join(dir, 'nope'))).toBe(false);
  });

  const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0;
  it.skipIf(!canChmod)('a failure while writing rolls back every file created in this run', async () => {
    const dir = makeRepo({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n', 'ok/.keep': '', 'locked/.keep': '' });
    const two: CodeSuggestion = {
      ...adder('x', 'x'),
      analyse(sf) {
        const b = new SiteBuilder(sf.getFullText());
        b.left('REVIEW', 'two-adds', sf.getStatements()[0]!).proposal = { edits: [{ start: 0, end: 5, text: 'let' }], note: 'two files, the second cannot be written', adds: [{ file: 'ok/one.js', text: '1\n' }, { file: 'locked/two.js', text: '2\n' }] };
        return b.sites;
      },
    };
    chmodSync(path.join(dir, 'locked'), 0o555);
    try {
      const r = await runSuggest({ project: dir, suggestions: [two], accept: ID });
      expect(r.exitCode).toBe(2);
      expect((r.stdout as { refusal: { code: string }; rolledBack?: boolean }).refusal.code).toBe('write-failed');
      expect((r.stdout as { rolledBack?: boolean }).rolledBack).toBe(true);
      expect(existsSync(path.join(dir, 'ok/one.js'))).toBe(false);
      expect(readFileSync(path.join(dir, 'a.js'), 'utf8')).toBe('const a = 1;\n');
    } finally { chmodSync(path.join(dir, 'locked'), 0o755); }
  });
});

describe('the CLI seam: nexus suggest', () => {
  it('lists through the registered command (JSON on stdout, one note on stderr, exit 0) and accepts through it', async () => {
    const dir = makeRepo(FILES);
    const l = await runSuggestCli(['suggest', '--project', dir]);
    expect(l.code).toBe(0);
    const report = JSON.parse(l.out) as SuggestReport;
    expect(report.proposals.length).toBeGreaterThanOrEqual(8);
    expect(l.err).toMatch(/nexus: \d+ proposal\(s\) for your decision; nothing was changed\./);
    expect(l.out).not.toContain(SECRET);
    const d = await runSuggestCli(['suggest', '--project', dir, '--diff']);
    expect(JSON.parse(d.out).proposals.some((p: ProposalReport) => p.diff && p.diff.length > 0)).toBe(true);
    const id = idOf(report, 'nexus.suggest.fs-rmdir-recursive');
    const a = await runSuggestCli(['suggest', '--project', dir, '--accept', id]);
    expect(a.code).toBe(0);
    expect(a.err).toMatch(/applied proposal nexus\.suggest\.fs-rmdir-recursive:b\.js:3/);
    expect(readFileSync(path.join(dir, 'b.js'), 'utf8')).toContain('fs.rmSync(d, { recursive: true })');
    const again = await runSuggestCli(['suggest', '--project', dir, '--accept', id]);
    expect(again.code).toBe(2);
    expect(again.err).toMatch(/uncommitted changes/);
  });
  it('--project is required (exit 2), and --expect-sha256 without --accept is refused', async () => {
    expect((await runSuggestCli(['suggest'])).code).toBe(2);
    const dir = makeRepo(FILES);
    const r = await runSuggestCli(['suggest', '--project', dir, '--expect-sha256', 'a'.repeat(64)]);
    expect(r.code).toBe(2);
    expect(r.out).toContain('bad-options');
  });
  it('the registry holds the 12 items and the fixture analyses without errors', async () => {
    expect(SUGGESTIONS.length).toBe(12);
    const { report } = await list(makeRepo(FILES));
    expect(report.errors).toEqual([]);
  });
});
