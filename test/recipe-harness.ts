import { expect } from 'vitest';
import { applyEdits, lineStarts, verifyOutsideRanges, verifyReparse, type Site } from '../src/core/edit.js';
import { countRewrites, safeEdits, type Recipe, type RecipeContext } from '../src/core/recipe.js';
import { newAnalysisProject } from '../src/core/project.js';
import { getRecipe } from '../src/recipes/index.js';
import { LOOKALIKES_T34 } from './t34-lookalikes.js';
import { LOOKALIKES_T35 } from './t35-lookalikes.js';

/**
 * Shared harness for every recipe (T24). Running a recipe through `harness(id)` checks, on EVERY call:
 *  - REVIEW and UNPROVEN sites carry no edit; every edit lies inside the line range its site reports;
 *  - bytes outside the edited ranges are identical (verifyOutsideRanges);
 *  - the result parses with no new syntax diagnostic;
 *  - the recipe is idempotent (a second run changes nothing) and deterministic (a second analysis is identical).
 * It returns { text, edits } so the original assertions of each recipe test keep working unchanged.
 */
export interface HarnessRun { text: string; edits: number; sites: Site[] }

const BOM = '\uFEFF';

type Subject = string | Recipe;
const recipeOf = (s: Subject): Recipe => (typeof s === 'string' ? getRecipe(s) : s);

function once(subject: Subject, file: string, input: string, ctx?: RecipeContext): { out: string; edits: number; sites: Site[]; body: string; allEdits: ReturnType<typeof safeEdits> } {
  const body = input.startsWith(BOM) ? input.slice(1) : input;
  const sf = newAnalysisProject().createSourceFile('/' + file, body);
  const sites = recipeOf(subject).analyse(sf, ctx);
  const allEdits = safeEdits(sites);
  const outBody = allEdits.length > 0 ? applyEdits(body, allEdits) : body;
  return { out: (input.startsWith(BOM) ? BOM : '') + outBody, edits: countRewrites(sites), sites, body, allEdits };
}

export function runRecipe(subject: Subject, file: string, input: string, opts: { checkIdempotent?: boolean; ctx?: RecipeContext } = {}): HarnessRun {
  const id = recipeOf(subject).id;
  const a = once(subject, file, input, opts.ctx);
  const starts = lineStarts(a.body);
  const last = starts.length;
  for (const s of a.sites) {
    if (s.confidence !== 'SAFE') expect(s.edits, `${id}: a ${s.confidence} site must not carry edits`).toEqual([]);
    expect(s.startLine >= 1 && s.endLine >= s.startLine && s.endLine <= last, `${id}: site lines ${s.startLine}-${s.endLine} are out of range`).toBe(true);
    for (const e of s.edits) {
      const lo = starts[s.startLine - 1]!;
      const hi = s.endLine < last ? starts[s.endLine]! : a.body.length;
      expect(e.start >= lo && e.end <= hi, `${id}: an edit lies outside the lines (${s.startLine}-${s.endLine}) its site reports`).toBe(true);
    }
  }
  const outBody = a.out.startsWith(BOM) ? a.out.slice(1) : a.out;
  expect(verifyOutsideRanges(a.body, outBody, a.allEdits), `${id}: bytes changed outside the edited ranges`).toBeNull();
  expect(verifyReparse(file, a.body, outBody), `${id}: the result has a new syntax error`).toBeNull();
  const b = once(subject, file, input, opts.ctx);
  expect(JSON.stringify(b.sites), `${id}: two analyses of the same text differ`).toBe(JSON.stringify(a.sites));
  if (opts.checkIdempotent !== false) {
    const again = once(subject, file, a.out, opts.ctx);
    expect(again.edits, `${id}: a second run made more edits (not idempotent)`).toBe(0);
    expect(again.out, `${id}: a second run changed the text (not idempotent)`).toBe(a.out);
  }
  return { text: a.out, edits: a.edits, sites: a.sites };
}

/** `const run = harness('nexus.x')` then `run('a.ts', source)` returns { text, edits }. Drop-in for the old runOnText. */
export function harness(id: string, ctx?: RecipeContext): (file: string, text: string) => { text: string; edits: number } {
  return (file, text) => {
    const r = runRecipe(id, file, text, { ctx });
    return { text: r.text, edits: r.edits };
  };
}

/** A lookalike must not be rewritten: no SAFE site, text identical. REVIEW and UNPROVEN sites are allowed. */
export function expectLookalikeUntouched(id: string, file: string, input: string, ctx?: RecipeContext): void {
  const r = runRecipe(id, file, input, { ctx });
  expect(r.sites.filter((s) => s.confidence === 'SAFE'), `${id}: a lookalike was treated as the real API`).toEqual([]);
  expect(r.text).toBe(input);
  expect(r.edits).toBe(0);
}

/**
 * Lookalikes for every recipe: code that has the right NAME but is not the Node.js API (a shadowing local, a parameter,
 * another module, text in a string or a comment). A new recipe without an entry here fails test/recipe-harness.test.ts.
 */
const LOOKALIKES_BASE: Record<string, Array<{ name: string; file: string; source: string }>> = {
  'nexus.util-is-array': [
    { name: 'local object named util', file: 'a.js', source: 'const util = { isArray: (x) => true };\nutil.isArray(1);\n' },
    { name: 'parameter named util', file: 'a.js', source: 'function f(util) { return util.isArray(1); }\n' },
    { name: 'another module imported as util', file: 'a.mjs', source: "import util from './my-util.js';\nutil.isArray(1);\n" },
    { name: 'text in a string and a comment', file: 'a.js', source: "// util.isArray(x)\nconst s = 'util.isArray(x)';\n" },
  ],
  'nexus.util-is-buffer': [
    { name: 'local object named util', file: 'a.js', source: 'const util = { isBuffer: (x) => true };\nutil.isBuffer(1);\n' },
    { name: 'parameter named util', file: 'a.js', source: 'function f(util) { return util.isBuffer(1); }\n' },
    { name: 'another module imported as util', file: 'a.mjs', source: "import util from './my-util.js';\nutil.isBuffer(1);\n" },
    { name: 'text in a string and a comment', file: 'a.js', source: "// util.isBuffer(x)\nconst s = 'util.isBuffer(x)';\n" },
    { name: 'own Buffer class shadows the global', file: 'a.js', source: "const util = require('util');\nclass Buffer {}\nutil.isBuffer(1);\n" },
  ],
  'nexus.util-is-typeof': [
    { name: 'local object named util', file: 'a.js', source: 'const util = { isString: (x) => true };\nutil.isString(1);\n' },
    { name: 'parameter named util', file: 'a.js', source: 'function f(util, x) { return util.isNull(x); }\n' },
    { name: 'another module imported as util', file: 'a.mjs', source: "import util from './my-util.js';\nutil.isNumber(1);\n" },
    { name: 'text in a string and a comment', file: 'a.js', source: "// util.isString(x)\nconst s = 'util.isString(x)';\n" },
    { name: 'a method called isString on another object', file: 'a.js', source: 'const lodash = require(\'lodash\');\nlodash.isString(1);\n' },
  ],
  'nexus.import-assertions-to-attributes': [
    { name: 'inside a string', file: 'a.js', source: "const s = \"import x from './x.json' assert { type: 'json' }\";\n" },
    { name: 'inside a comment', file: 'a.js', source: "// import a from './a.json' assert { type: 'json' }\nexport const a = 1;\n" },
    { name: 'already uses with', file: 'a.mjs', source: "import d from './d.json' with { type: 'json' };\nexport default d;\n" },
    { name: 'a property named assert on a plain object', file: 'a.js', source: 'const o = { assert: 1 };\nfoo(o);\n' },
  ],
  'nexus.fs-access-constants': [
    { name: 'local object named fs', file: 'a.js', source: 'const fs = { F_OK: 0 };\nfs.F_OK;\n' },
    { name: 'another module imported as fs', file: 'a.mjs', source: "import fs from './fake-fs.js';\nfs.F_OK;\n" },
    { name: 'parameter named fs', file: 'a.js', source: 'function f(fs) { return fs.R_OK; }\n' },
    { name: 'text in a string', file: 'a.js', source: "const s = 'fs.F_OK';\n" },
  ],
  'nexus.util-extend': [
    { name: 'local object named util', file: 'a.js', source: 'const util = { _extend(a, b) {} };\nutil._extend(a, { x: 1 });\n' },
    { name: 'parameter named util', file: 'a.js', source: 'function f(util) { util._extend(a, { x: 1 }); }\n' },
    { name: 'another module imported as util', file: 'a.mjs', source: "import util from './util.js';\nutil._extend(a, { x: 1 });\n" },
    { name: 'text in a comment', file: 'a.js', source: '// util._extend(a, { x: 1 })\n' },
  ],
  'nexus.slowbuffer': [
    { name: 'function declared in the file', file: 'a.js', source: 'function SlowBuffer(n) { return n; }\nnew SlowBuffer(1);\n' },
    { name: 'imported from another module', file: 'a.mjs', source: "import { SlowBuffer } from './mine.js';\nSlowBuffer(1);\n" },
    { name: 'parameter named SlowBuffer', file: 'a.js', source: 'function f(SlowBuffer) { return new SlowBuffer(1); }\n' },
    { name: 'text in a string', file: 'a.js', source: "const s = 'new SlowBuffer(8)';\n" },
  ],
  'nexus.express-5': [
    { name: 'local object with del method', file: 'a.js', source: 'const app = { del(x) { return x; } };\napp.del("/x");\n' },
    { name: 'non-express router', file: 'a.js', source: 'const router = makeRouter();\nrouter.del("/x", fn);\n' },
    { name: 'res.json outside express handler', file: 'a.js', source: 'function send(res) { res.json(200, { ok: true }); }\n' },
  ],
  'nexus.fastify-5': [
    { name: 'local object with listen', file: 'a.js', source: 'const server = { listen(p) { return p; } };\nserver.listen(3000);\n' },
    { name: 'req.connection outside fastify', file: 'a.js', source: 'function readIp(req) { return req.connection; }\n' },
    { name: 'reply.sent outside fastify', file: 'a.js', source: 'const reply = { sent: false };\nreply.sent = true;\n' },
  ],
  'nexus.jest-upgrade': [
    { name: 'shadowed jest object', file: 'a.ts', source: 'const jest = { resetModuleRegistry() {} };\njest.resetModuleRegistry();\n' },
    { name: 'shadowed expect fn', file: 'a.ts', source: 'const expect = (v: unknown) => ({ toThrowError() {} });\nexpect(1).toThrowError();\n' },
    { name: 'other helper toThrowError', file: 'a.ts', source: 'const h = { toThrowError() {} };\nh.toThrowError();\n' },
  ],
  'nexus.nestjs-upgrade': [
    { name: 'local CacheModule object', file: 'a.ts', source: 'const CacheModule = { register() {} };\nCacheModule.register();\n' },
    { name: 'non-nest NestFactory', file: 'a.ts', source: 'const NestFactory = { create() {} };\nNestFactory.create({});\n' },
    { name: 'import from custom module', file: 'a.ts', source: "import { CacheModule } from './cache.js';\nCacheModule.register();\n" },
  ],
  'nexus.koa-next-upgrade': [
    { name: 'non-koa throw', file: 'a.js', source: "const ctx = { throw() {} };\nctx.throw('err', 400);\n" },
    { name: 'koa ctx.throw already status-first', file: 'a.js', source: "const Koa = require('koa');\nconst app = new Koa();\napp.use((ctx) => ctx.throw(404, 'missing'));\n" },
    { name: 'next/image already modern', file: 'a.tsx', source: "import Image from 'next/image';\nexport const Img = Image;\n" },
  ],
  'nexus.process-assert': [
    { name: 'shadowed process variable', file: 'a.js', source: 'function f(process) { process.assert(true); }\n' },
    { name: 'custom object assert', file: 'a.js', source: 'const runner = { assert(x) { return x; } };\nrunner.assert(1);\n' },
    { name: 'text in comment', file: 'a.js', source: '// process.assert(true)\nconst x = 1;\n' },
  ],
  'nexus.url-parse': [
    { name: 'local url object', file: 'a.js', source: "const url = { parse(s) { return s; } };\nurl.parse('https://example.com');\n" },
    { name: 'another module named url', file: 'a.mjs', source: "import url from './my-url.js';\nurl.parse('https://example.com');\n" },
    { name: 'text in string', file: 'a.js', source: "const s = \"url.parse('https://example.com')\";\n" },
  ],
};

export const LOOKALIKES: Record<string, Array<{ name: string; file: string; source: string }>> = { ...LOOKALIKES_BASE, ...LOOKALIKES_T34, ...LOOKALIKES_T35 };
