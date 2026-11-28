import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { applyEdits, changedHunks, verifyOutsideRanges, verifyReparse, type Site } from '../src/core/edit.js';
import { newAnalysisProject } from '../src/core/project.js';
import type { Recipe } from '../src/core/recipe.js';
import { SUGGESTIONS, SUGGESTION_IDS, getSuggestion, suggestionCatalogue } from '../src/recipes/suggest/index.js';
import type { CodeSuggestion, Suggestion, SuggestContext } from '../src/recipes/suggest/types.js';
import { allCaseFiles, loadCaseFile, toRecipeContext } from './catalogue-cases.js';
import { runRecipe } from './recipe-harness.js';
import { SUGGEST_LOOKALIKES } from './t37-lookalikes.js';

/**
 * T37 corpus test: every case and lookalike of the 12 nexus.suggest.* case files, plus our own lookalikes, run against the real analysers.
 * kind `review`: the site is REVIEW (or UNPROVEN where the case says so) and the proposal text equals the case's proposal;
 * kind `unchanged`: no proposal. Then determinism, idempotency (after the proposal is applied a second analysis proposes nothing), the shared recipe harness
 * (REVIEW sites carry no edits, edits only through `proposal`), and the rules that never bend (R15: dependency specs and lockfiles are never edited).
 */
const root = path.resolve(import.meta.dirname, '..');
const CASE_IDS = readdirSync(path.join(root, 'test', 'catalogue', 'cases')).filter((f) => /^nexus\.suggest\..*\.json$/.test(f)).map((f) => f.replace(/\.json$/, '')).sort();

/** Items whose proposal is advice (a command or a decision): the case text must appear in the note, and there is nothing to apply. */
const ADVICE = new Set(['nexus.suggest.dns-result-order', 'nexus.suggest.types-node-bump', 'nexus.suggest.legacy-provider-flag']);
/** The case's proposal text is an excerpt of the changed line (it omits the surrounding createServer wrapper). Recorded in HANDOFF section 6; the case is not changed. */
const EXCERPT = new Set(['nexus.suggest.http-outgoing-headers']);

export function analyseOne(s: Suggestion, file: string, text: string, ctx?: SuggestContext): Site[] {
  if (s.kind === 'config') return s.analyse({ path: file, text }, ctx);
  const sf = newAnalysisProject().createSourceFile('/' + file, text, { overwrite: true });
  return s.analyse(sf, ctx);
}

const withProposal = (sites: Site[]): Site[] => sites.filter((x) => x.proposal);
const asRecipe = (s: CodeSuggestion): Recipe => ({ id: s.id, description: s.description, appliesTo: 0, risk: s.risk, bankingSensitive: s.bankingSensitive, analyse: s.analyse, apply: () => 0 });

describe('T37 registry', () => {
  it('has exactly the 12 catalogue REVIEW-suggest items, each with a case file', () => {
    expect(CASE_IDS).toHaveLength(12);
    expect([...SUGGESTION_IDS].sort()).toEqual(CASE_IDS);
    expect(new Set(SUGGESTION_IDS).size).toBe(12);
  });
  it('every entry says why it is not an automatic rewrite (a REJECTED.md row) and has metadata', () => {
    for (const s of SUGGESTIONS) {
      expect(s.why, s.id).toMatch(/REJECTED R\d+/);
      expect(s.description.length, s.id).toBeGreaterThan(20);
      expect(['code', 'config']).toContain(s.kind);
      expect(s.affects.length).toBeGreaterThan(0);
      if (s.kind === 'config') expect(s.files.length).toBeGreaterThan(0);
    }
    expect(suggestionCatalogue()).toHaveLength(12);
    expect(() => getSuggestion('nexus.suggest.nope')).toThrow(/Unknown suggestion/);
  });
  it('only the events-listenercount entry is a no-op, and it reports nothing for any input', () => {
    expect(SUGGESTIONS.filter((s) => s.noop).map((s) => s.id)).toEqual(['nexus.suggest.events-listenercount']);
    const s = getSuggestion('nexus.suggest.events-listenercount');
    for (const src of ["const events = require('events');\nevents.listenerCount(em, 'x');\n", "import { listenerCount } from 'events';\nlistenerCount(em, 'x');\n", 'x.listenerCount(1);\n']) {
      expect(analyseOne(s, 'a.js', src)).toEqual([]);
    }
  });
  it('advice-only entries are marked not applicable; the others can apply an edit', () => {
    for (const s of SUGGESTIONS) {
      if (s.noop) continue;
      expect(s.applicable, s.id).toBe(!ADVICE.has(s.id));
    }
  });
  it('suggestions are not recipes: `nexus run` cannot reach them', () => {
    const index = readFileSync(path.join(root, 'src', 'recipes', 'index.ts'), 'utf8');
    expect(index).not.toMatch(/suggest/);
  });
});

for (const id of CASE_IDS) {
  const s = getSuggestion(id);
  const spec = loadCaseFile(id);
  describe(id, () => {
    for (const c of spec.cases) {
      it(`case: ${c.name}`, () => {
        const ctx = toRecipeContext(c.ctx) as SuggestContext | undefined;
        const sites = analyseOne(s, c.file, c.input, ctx);
        if (c.kind === 'unchanged') {
          expect(withProposal(sites), 'an unchanged case must not carry a proposal').toEqual([]);
          if (s.noop) expect(sites).toEqual([]);
          return;
        }
        // The REVIEW rule of the shared harness: no site carries edits.
        for (const x of sites) expect(x.edits, `${id}: a ${x.confidence} site must not carry edits`).toEqual([]);
        for (const want of c.sites ?? []) {
          expect(sites.some((x) => x.confidence === want.confidence && (!want.reason || x.reason === want.reason)), `expected ${JSON.stringify(want)} in ${JSON.stringify(sites.map((x) => [x.confidence, x.reason]))}`).toBe(true);
        }
        const proposals = withProposal(sites);
        if (c.proposal === undefined) {
          if (!ADVICE.has(id)) expect(proposals, 'a case without a proposal must not get one').toEqual([]);
          return;
        }
        expect(proposals, 'one proposal for the case').toHaveLength(1);
        const p = proposals[0]!.proposal!;
        expect(p.note.length).toBeGreaterThan(20);
        if (ADVICE.has(id)) {
          expect(p.edits, 'advice never carries edits').toEqual([]);
          expect(p.adds ?? []).toEqual([]);
          expect(p.note).toContain(c.proposal);
          return;
        }
        expect(p.edits.length).toBeGreaterThan(0);
        const hunks = changedHunks(c.input, p.edits);
        if (EXCERPT.has(id)) expect(hunks.some((h) => h.includes(c.proposal!)), JSON.stringify(hunks)).toBe(true);
        else expect(hunks, 'the proposal text equals the case proposal').toContain(c.proposal);
        // sound: bytes outside the ranges are intact and the result still parses
        const after = applyEdits(c.input, p.edits);
        expect(verifyOutsideRanges(c.input, after, p.edits)).toBeNull();
        expect(verifyReparse(c.file, c.input, after)).toBeNull();
        // idempotency: after the proposal is applied, the same analysis proposes nothing
        expect(withProposal(analyseOne(s, c.file, after, ctx)), 'proposed again after it was applied').toEqual([]);
        // determinism
        expect(JSON.stringify(analyseOne(s, c.file, c.input, ctx))).toBe(JSON.stringify(sites));
      });
    }
    const lookalikes = [
      ...(spec.lookalikes ?? []).map((l) => ({ name: `case: ${l.name}`, file: l.file, source: l.source, ctx: toRecipeContext(l.ctx) as SuggestContext | undefined, noProposal: false })),
      ...(SUGGEST_LOOKALIKES[id] ?? []).map((l) => ({ name: l.name, file: l.file, source: l.source, ctx: l.ctx, noProposal: l.noProposal === true })),
    ];
    it('has at least two lookalikes of its own', () => expect((SUGGEST_LOOKALIKES[id] ?? []).length).toBeGreaterThanOrEqual(2));
    for (const l of lookalikes) {
      it(`lookalike: ${l.name}`, () => {
        const sites = analyseOne(s, l.file, l.source, l.ctx);
        expect(withProposal(sites), 'a lookalike must not get a proposal').toEqual([]);
        if (!l.noProposal) expect(sites, 'a lookalike must not even be reported').toEqual([]);
        for (const x of sites) expect(x.edits).toEqual([]);
      });
    }
  });
}

describe('T37 shared recipe harness on the code suggestions (REVIEW without edits, line ranges, determinism, idempotency)', () => {
  const codeCases = allCaseFiles().filter((f) => f.recipeId.startsWith('nexus.suggest.'));
  for (const f of codeCases) {
    const s = getSuggestion(f.recipeId);
    if (s.kind !== 'code') continue;
    for (const c of f.cases) {
      it(`${f.recipeId}: ${c.name}`, () => {
        const run = runRecipe(asRecipe(s), c.file, c.input, { ctx: toRecipeContext(c.ctx) });
        expect(run.edits).toBe(0); // nothing is SAFE: nothing is ever written by a runner
        expect(run.text).toBe(c.input);
      });
    }
  }
});

describe('T37 determinism over the whole corpus', () => {
  it('two analyses of every case and lookalike give identical sites, including proposals', () => {
    for (const id of CASE_IDS) {
      const s = getSuggestion(id);
      const items = [...loadCaseFile(id).cases.map((c) => ({ file: c.file, text: c.input, ctx: toRecipeContext(c.ctx) as SuggestContext | undefined })), ...(SUGGEST_LOOKALIKES[id] ?? []).map((l) => ({ file: l.file, text: l.source, ctx: l.ctx }))];
      for (const it of items) expect(JSON.stringify(analyseOne(s, it.file, it.text, it.ctx)), id).toBe(JSON.stringify(analyseOne(s, it.file, it.text, it.ctx)));
    }
  });
});

describe('T37 R15: dependency specs and lockfiles are NEVER edited by any proposal', () => {
  it('no proposal on package.json or a lockfile carries an edit or an added file, across the whole corpus', () => {
    const lockish = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/;
    let seen = 0;
    for (const id of CASE_IDS) {
      const s = getSuggestion(id);
      const items = [...loadCaseFile(id).cases.map((c) => ({ file: c.file, text: c.input, ctx: toRecipeContext(c.ctx) as SuggestContext | undefined })), ...(SUGGEST_LOOKALIKES[id] ?? []).map((l) => ({ file: l.file, text: l.source, ctx: l.ctx }))];
      for (const it of items) {
        for (const site of analyseOne(s, it.file, it.text, it.ctx)) {
          if (site.proposal && lockish.test(it.file)) { seen++; expect(site.proposal.edits).toEqual([]); expect(site.proposal.adds ?? []).toEqual([]); }
          for (const a of site.proposal?.adds ?? []) expect(a.file).not.toMatch(lockish);
        }
      }
    }
    expect(seen).toBeGreaterThanOrEqual(2); // types-node-bump and legacy-provider-flag cases are package.json
  });
});

describe('T37 sandbox compliance of src/recipes/suggest (test/sandbox.test.ts walks this folder too)', () => {
  const dir = path.join(root, 'src', 'recipes', 'suggest');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  it('has the registry, the analysers and no fs, network, process, clock or random use', () => {
    expect(files).toContain('index.ts');
    expect(files.length).toBeGreaterThanOrEqual(14);
    const forbiddenImport = /from\s+['"](?:node:)?(?:fs|fs\/promises|net|http|https|http2|tls|dgram|dns|child_process|cluster|worker_threads|vm|os|path)['"]/;
    const forbiddenUse = /\b(?:process\.(?:env|cwd|argv|hrtime|exit)|Date\.now|new Date|Math\.random|performance\.now|require\(|fetch\()/;
    for (const f of files) {
      const text = readFileSync(path.join(dir, f), 'utf8');
      // comments and string literals may name these APIs (the process.assert analyser talks about `process`): strip them first
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");
      expect(code, f).not.toMatch(forbiddenImport);
      expect(code, f).not.toMatch(forbiddenUse);
    }
  });
  it('imports only relative modules inside src/recipes and src/core pure modules, never the command or scanner layers', () => {
    for (const f of files) {
      const text = readFileSync(path.join(dir, f), 'utf8');
      for (const m of text.matchAll(/from\s+'(\.[^']+)'/g)) {
        // target.js is the one migration-target constant (pure; no file system). See DECISIONS D43.
        expect(m[1], `${f} imports ${m[1]}`).toMatch(/^\.\/|^\.\.\/bind\.js$|^\.\.\/\.\.\/core\/(edit|binding|recipe|project|target)\.js$/);
      }
    }
  });
});

describe('T37 analyser details that the case files do not pin down', () => {
  const run = (id: string, file: string, text: string, ctx?: SuggestContext): Site[] => analyseOne(getSuggestion(id), file, text, ctx);
  const apply = (text: string, sites: Site[], n = 0): string => applyEdits(text, withProposal(sites)[n]!.proposal!.edits);

  it('createCipher: createDecipher, ecb (null IV), TypeScript typing, helper appended once, CRLF kept', () => {
    const id = 'nexus.suggest.createcipher-evp-helper';
    const dec = "const crypto = require('crypto');\nfunction open(data) {\n  const d = crypto.createDecipher('aes-128-ecb', secret);\n  return d.update(data);\n}\n";
    const out = apply(dec, run(id, 'a.js', dec));
    expect(out).toContain("  const { key } = legacyKeyIv(secret, 16, 0);\n  const d = crypto.createDecipheriv('aes-128-ecb', key, null);");
    expect(out.match(/function legacyKeyIv/g)).toHaveLength(1);
    const ts = "import * as crypto from 'crypto';\nexport const c = (p: string) => 1;\nexport function f(p: string) {\n  return crypto.createCipher('aes-256-cbc', p);\n}\n";
    const tsOut = apply(ts, run(id, 'a.ts', ts));
    expect(tsOut).toContain('function legacyKeyIv(password: string | Buffer, keyLen: number, ivLen: number): { key: Buffer; iv: Buffer }');
    expect(tsOut).toContain("  const { key, iv } = legacyKeyIv(p, 32, 16);\n  return crypto.createCipheriv('aes-256-cbc', key, iv);");
    const crlf = "const crypto = require('crypto');\r\nconst c = crypto.createCipher('aes-256-cbc', pw);\r\n";
    const crlfOut = apply(crlf, run(id, 'a.js', crlf));
    expect(crlfOut.replace(/\r\n/g, '')).not.toContain('\n');
    expect(crlfOut.includes('\r\n')).toBe(true);
    expect(crlfOut.split('\n').every((l, i, a) => i === a.length - 1 || l.endsWith('\r'))).toBe(true);
  });
  it('createCipher: a second call after the first was accepted reuses the identical helper; a foreign helper name is UNPROVEN', () => {
    const id = 'nexus.suggest.createcipher-evp-helper';
    const two = "const crypto = require('crypto');\nconst a = crypto.createCipher('aes-256-cbc', p1);\nconst b = crypto.createCipher('aes-256-cbc', p2);\n";
    const first = apply(two, run(id, 'a.js', two), 0);
    const second = run(id, 'a.js', first);
    expect(withProposal(second)).toHaveLength(1);
    const final = apply(first, second);
    expect(final.match(/function legacyKeyIv/g)).toHaveLength(1);
    expect(run(id, 'a.js', final)).toEqual([]);
    const foreign = "const crypto = require('crypto');\nfunction legacyKeyIv() { return 1; }\nconst c = crypto.createCipher('aes-256-cbc', p);\n";
    expect(run(id, 'a.js', foreign).map((s) => [s.confidence, s.reason])).toEqual([['UNPROVEN', 'helper-name-taken']]);
  });
  it('createCipher: names key/iv taken in the block -> other names; unsupported shapes and algorithms are UNPROVEN with a reason', () => {
    const id = 'nexus.suggest.createcipher-evp-helper';
    const taken = "const crypto = require('crypto');\nconst key = loadKey();\nconst c = crypto.createCipher('aes-256-cbc', pw);\n";
    const out = apply(taken, run(id, 'a.js', taken));
    expect(out).toContain('const { key: legacyKey, iv: legacyIv } = legacyKeyIv(pw, 32, 16);');
    expect(out).toContain("crypto.createCipheriv('aes-256-cbc', legacyKey, legacyIv)");
    const reasons = (src: string): string[] => run(id, 'a.js', src).map((s) => s.reason);
    expect(reasons("const crypto = require('crypto');\nconst f = () => crypto.createCipher('aes-256-cbc', pw);\n")).toEqual(['shape-not-supported']);
    expect(reasons("const crypto = require('crypto');\ncrypto.createCipher('aes-128-ctr', pw);\n")).toEqual(['algorithm-not-in-verified-list']);
    expect(reasons("const crypto = require('crypto');\ncrypto.createCipher('aes-256-cbc', pw, opts);\n")).toEqual(['arguments-not-supported']);
    expect(reasons("require('crypto').createCipher('aes-256-cbc', pw);\n")).toEqual(['direct-require-call']);
    expect(reasons("function g() {\n  const crypto = require('crypto');\n  const c = crypto.createCipher('aes-256-cbc', pw);\n}\n")).toEqual(['binding-not-module-level']);
    expect(reasons("const crypto = require('crypto');\nclass Buffer {}\nconst c = crypto.createCipher('aes-256-cbc', pw);\n")).toEqual(['buffer-shadowed']);
    expect(reasons("const crypto = require('crypto');\nif (x) crypto.createCipher('aes-256-cbc', pw);\n")).toEqual(['shape-not-supported']);
  });
  it('process-assert: ESM gets an import after the last import, node: style is followed, an existing assert import is reused', () => {
    const id = 'nexus.suggest.process-assert';
    const esm = "import fs from 'node:fs';\nimport os from 'node:os';\n\nprocess.assert(ok, 'bad');\n";
    expect(apply(esm, run(id, 'a.mjs', esm))).toBe("import fs from 'node:fs';\nimport os from 'node:os';\nimport assert from 'node:assert';\n\nassert(ok, 'bad');\n");
    const cjs = "'use strict';\nconst fs = require('fs');\nconst os = require('os');\n\nprocess.assert(ok, 'bad');\n";
    expect(apply(cjs, run(id, 'a.js', cjs))).toBe("'use strict';\nconst fs = require('fs');\nconst os = require('os');\nconst assert = require('assert');\n\nassert(ok, 'bad');\n");
    const reuse = "import assert from 'assert';\nprocess.assert(ok, 'bad');\n";
    expect(apply(reuse, run(id, 'a.js', reuse))).toBe("import assert from 'assert';\nassert(ok, 'bad');\n");
    const crlf = "process.assert(ok, 'bad');\r\n";
    expect(apply(crlf, run(id, 'a.js', crlf))).toBe("const assert = require('assert');\r\nassert(ok, 'bad');\r\n");
  });
  it('util-is-error: parentheses by context, named import call, operand needing parentheses', () => {
    const id = 'nexus.suggest.util-is-error';
    const t = (body: string): string => {
      const src = `const util = require('util');\n${body}\n`;
      return apply(src, run(id, 'a.js', src)).split('\n')[1]!;
    };
    expect(t('if (!util.isError(e)) f();')).toBe('if (!(e instanceof Error)) f();');
    expect(t('const ok = util.isError(e) && g(e);')).toBe('const ok = e instanceof Error && g(e);');
    expect(t('const n = 1 + util.isError(e);')).toBe('const n = 1 + (e instanceof Error);');
    expect(t('const v = util.isError(a || b);')).toBe('const v = (a || b) instanceof Error;');
    expect(t('const v = util.isError(await p);')).toBe('const v = (await p) instanceof Error;');
    expect(t('const v = util.isError(e) ? 1 : 2;')).toBe('const v = e instanceof Error ? 1 : 2;');
    const named = "import { isError } from 'util';\nconst v = isError(e.cause);\n";
    expect(apply(named, run(id, 'a.mjs', named))).toBe("import { isError } from 'util';\nconst v = e.cause instanceof Error;\n");
  });
  it('fs-rmdir-recursive: rmdirSync, callback form and fs.promises; the options text is untouched, force is never added', () => {
    const id = 'nexus.suggest.fs-rmdir-recursive';
    const src = "const fs = require('fs');\nfs.rmdir(dir, { recursive: true }, cb);\nawait fs.promises.rmdir(dir, { recursive: true });\nfs.rmdirSync(dir,{recursive:true});\n";
    const sites = run(id, 'a.js', src);
    expect(withProposal(sites)).toHaveLength(3);
    expect(apply(src, sites, 0)).toContain('fs.rm(dir, { recursive: true }, cb);');
    expect(apply(src, sites, 1)).toContain('await fs.promises.rm(dir, { recursive: true });');
    expect(apply(src, sites, 2)).toContain('fs.rmSync(dir,{recursive:true});');
    for (const s of withProposal(sites)) expect(JSON.stringify(s.proposal!.edits)).not.toContain('force');
    const fsp = "import { rmdir } from 'node:fs/promises';\nimport * as fsp from 'node:fs/promises';\nawait fsp.rmdir(d, { recursive: true });\n";
    expect(apply(fsp, run(id, 'a.mjs', fsp))).toContain('await fsp.rm(d, { recursive: true });');
  });
  it('node-protocol-prefix: import, export-from, import-equals, dynamic import and subpaths get the prefix; quotes are kept', () => {
    const id = 'nexus.suggest.node-protocol-prefix';
    const ctx: SuggestContext = { styleNodeProtocol: true };
    const src = "import fs from 'fs';\nexport * from \"path\";\nimport pf = require('fs/promises');\nconst m = await import('os');\nconst u = require(`util`);\n";
    const sites = run(id, 'a.ts', src, ctx);
    const ps = withProposal(sites);
    expect(ps).toHaveLength(5);
    const all = applyEdits(src, ps.flatMap((p) => p.proposal!.edits));
    expect(all).toBe("import fs from 'node:fs';\nexport * from \"node:path\";\nimport pf = require('node:fs/promises');\nconst m = await import('node:os');\nconst u = require(`node:util`);\n");
  });
  it('dns-result-order: one site per file at the first literal; URL and host:port literals count', () => {
    const id = 'nexus.suggest.dns-result-order';
    for (const lit of ["'redis://localhost:6379'", "'http://LOCALHOST/health'", "'localhost:5432'", '`localhost`']) {
      const sites = run(id, 'a.js', `const a = 1;\nconnect(${lit});\nconnect('localhost');\n`);
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({ confidence: 'REVIEW', reason: 'localhost-without-order', startLine: 2, endLine: 2, edits: [] });
    }
  });
  it('buffer-ctor-typed: string with encoding, a typed alias, strict nullability and an untyped encoding', () => {
    const id = 'nexus.suggest.buffer-ctor-typed';
    const str = "export const f = (s: string) => new Buffer(s, 'utf8');\n";
    expect(apply(str, run(id, 'a.ts', str))).toBe("export const f = (s: string) => Buffer.from(s, 'utf8');\n");
    const enc = 'export const f = (s: string, e: string) => new Buffer(s, e);\n';
    expect(apply(enc, run(id, 'a.ts', enc))).toBe('export const f = (s: string, e: string) => Buffer.from(s, e);\n');
    const anyEnc = 'export const f = (s: string, e: any) => new Buffer(s, e);\n';
    expect(run(id, 'a.ts', anyEnc).map((s) => [s.confidence, s.reason])).toEqual([['REVIEW', 'encoding-not-provable']]);
    const opt = 'export const f = (n?: number) => new Buffer(n as number | undefined as never);\n';
    expect(withProposal(run(id, 'a.ts', opt))).toEqual([]);
    const local = 'export function f(n: number) { const size: number = n; return new Buffer(size); }\n';
    expect(apply(local, run(id, 'a.ts', local))).toContain('Buffer.alloc(size)');
    const shadow = 'class Buffer {}\nexport const f = (n: number) => new Buffer(n);\n';
    expect(withProposal(run(id, 'a.ts', shadow))).toEqual([]);
  });
  it('http-outgoing-headers: typed receivers, https, named createServer import; headerNames only through Object.keys', () => {
    const id = 'nexus.suggest.http-outgoing-headers';
    const typed = "import type { ServerResponse } from 'http';\nexport function log(res: ServerResponse) { return res._headers; }\n";
    expect(apply(typed, run(id, 'a.ts', typed))).toContain('return res.getHeaders();');
    const ns = "import * as http from 'node:http';\nexport function log(res: http.OutgoingMessage) { return res._headers; }\n";
    expect(apply(ns, run(id, 'a.ts', ns))).toContain('return res.getHeaders();');
    const named = "import { createServer } from 'https';\ncreateServer(opts, function (req, res) { log(res._headers); });\n";
    expect(apply(named, run(id, 'a.js', named))).toContain('log(res.getHeaders());');
    const keys = "const http = require('http');\nhttp.createServer((req, res) => { Object.keys(res._headerNames).forEach(f); });\n";
    expect(apply(keys, run(id, 'a.js', keys))).toContain('res.getHeaderNames().forEach(f);');
    const notType = "import type { ServerResponse } from './mine.js';\nexport function log(res: ServerResponse) { return res._headers; }\n";
    expect(withProposal(run(id, 'a.ts', notType))).toEqual([]);
  });
  it('url-parse-whatwg: const result with only provable reads is proposed; one other read stops it; a named import is supported', () => {
    const id = 'nexus.suggest.url-parse-whatwg';
    const ok = "const url = require('url');\nconst u = url.parse('https://a.example/x/y?z=1');\nlog(u.hostname, u.protocol, u.pathname);\n";
    expect(apply(ok, run(id, 'a.js', ok))).toContain("const u = new URL('https://a.example/x/y?z=1');");
    const bad = ok.replace('u.pathname', 'u.search');
    expect(withProposal(run(id, 'a.js', bad))).toEqual([]);
    const named = "import { parse } from 'url';\nconst h = parse('http://localhost:8080/').hostname;\n";
    expect(apply(named, run(id, 'a.mjs', named))).toContain("const h = new URL('http://localhost:8080/').hostname;");
    const shadow = "const url = require('url');\nfunction URL() {}\nconst h = url.parse('https://a.example/').hostname;\n";
    expect(run(id, 'a.js', shadow).map((s) => [s.confidence, s.reason])).toEqual([['REVIEW', 'url-shadowed']]);
  });
  it('types-node-bump: dependencies vs devDependencies, nested package, the exact command and compile hint, never an edit', () => {
    const id = 'nexus.suggest.types-node-bump';
    const dev = '{\n  "devDependencies": { "@types/node": "^14.18.0" },\n  "dependencies": { "@types/node": ">=16 <18" }\n}\n';
    const sites = run(id, 'svc/package.json', dev);
    expect(sites).toHaveLength(2);
    const notes = sites.map((s) => s.proposal!.note);
    expect(notes.some((n) => n.includes('npm install --save-dev @types/node@24 --registry <LEAP>') && n.includes('(run it in svc)'))).toBe(true);
    expect(notes.some((n) => n.includes('npm install --save @types/node@24 --registry <LEAP>'))).toBe(true);
    for (const n of notes) expect(n).toMatch(/npm run build|tsc --noEmit/);
    for (const s of sites) { expect(s.proposal!.edits).toEqual([]); expect(s.edits).toEqual([]); expect(s.confidence).toBe('REVIEW'); }
    expect(sites.map((s) => s.startLine).sort()).toEqual([2, 3]);
  });
  it('legacy-provider-flag: Dockerfile ENV and CMD, workflow, and the three flags; lines are reported, never edited', () => {
    const id = 'nexus.suggest.legacy-provider-flag';
    const docker = 'FROM node:24\nENV NODE_OPTIONS=--openssl-legacy-provider\n# comment --tls-min-v1.0\nRUN node --tls-min-v1.1 check.js\nCMD ["node", "--openssl-legacy-provider", "x.js"]\n';
    const sites = run(id, 'Dockerfile', docker);
    expect(sites.map((s) => s.startLine)).toEqual([2, 4, 5]);
    for (const s of sites) expect(s.proposal!.edits).toEqual([]);
    const wf = 'jobs:\n  b:\n    steps:\n      - run: NODE_OPTIONS=--openssl-legacy-provider npm run build\n';
    expect(run(id, '.github/workflows/ci.yml', wf).map((s) => s.startLine)).toEqual([4]);
  });
  it('node-protocol-prefix floors and the proposal on a CRLF file', () => {
    const id = 'nexus.suggest.node-protocol-prefix';
    const crlf = "const fs = require('fs');\r\nconst os = require('os');\r\n";
    const sites = run(id, 'a.js', crlf, { styleNodeProtocol: true });
    expect(applyEdits(crlf, withProposal(sites).flatMap((s) => s.proposal!.edits))).toBe("const fs = require('node:fs');\r\nconst os = require('node:os');\r\n");
  });
});
