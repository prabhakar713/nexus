import { defineRecipe, type Recipe } from '../core/recipe.js';
import { analyseUtilIsArray } from './util-is-array.js';
import { analyseImportAssertions } from './import-assertions.js';
import { analyseFsAccessConstants } from './fs-access-constants.js';
import { analyseUtilExtend } from './util-extend.js';
import { analyseSlowBuffer } from './slowbuffer.js';
import { analyseUtilIsBuffer } from './util-is-buffer.js';
import { analyseUtilIsTypeof } from './util-is-typeof.js';
import { analyseExpress5 } from './express-5.js';
import { analyseFastify5 } from './fastify-5.js';
import { analyseJestUpgrade } from './jest-30.js';
import { analyseKoaNextUpgrade } from './koa-next.js';
import { analyseNestJsUpgrade } from './nestjs-11.js';
import { analyseProcessAssert } from './process-assert.js';
import { analyseUrlParse } from './url-parse.js';
import { T34_RECIPES } from './t34-index.js';
import { T35_RECIPES } from './t35-index.js';

export const RECIPES: Recipe[] = [
  defineRecipe({
    id: 'nexus.util-is-array',
    description: 'util.isArray(x) -> Array.isArray(x). Binding-aware. Only SAFE sites are written. Destructured require, util[\'isArray\'] and a named import used as a value are REVIEW: reported and left unchanged (the detect rules also report them).',
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
  }, analyseUtilIsArray),
  defineRecipe({
    id: 'nexus.import-assertions-to-attributes',
    description: "import/export assert { ... } becomes with { ... }, including dynamic import options. Strings and comments are not changed. Does not rewrite other uses of the word assert. A shorthand { assert } option is REVIEW and left unchanged. Needs the keyword to be readable by the project: when the project's TypeScript is older than 5.3, or its Node is older than 18.20 (20.10 on the 20 line), every site is REVIEW and left unchanged.",
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
    outputFloor: '18.20.0',
  }, analyseImportAssertions),
  defineRecipe({
    id: 'nexus.fs-access-constants',
    description: 'fs.F_OK, R_OK, W_OK and X_OK become fs.constants.F_OK and the same for the other three. DEP0176 says to get those removed getters from fs.constants. A named import (import fs, { R_OK } from \'fs\') or destructured require is rewritten only when the file already has a namespace/default binding of fs that is declared once and every use of the name is a plain read: the uses become fs.constants.R_OK and the specifier is removed. Otherwise it is REVIEW: reported and NOT rewritten.',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  }, analyseFsAccessConstants),
  defineRecipe({
    id: 'nexus.util-extend',
    description: 'util._extend(target, { one: prop }) becomes Object.assign(target, { one: prop }) only when the call has exactly two arguments and the second is an object literal with exactly ONE plain property (no spread, computed key, accessor, method or __proto__). util._extend copies keys in reverse order, so with two or more properties the key order of the target can change. DEP0060 names Object.assign as the replacement and does not state equivalence for a non-object source, so every other shape is REVIEW and left for manual review (NX-R007). A destructured require is not rewritten.',
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
  }, analyseUtilExtend),
  defineRecipe({
    id: 'nexus.slowbuffer',
    description: 'new SlowBuffer(n) and SlowBuffer(n) from node:buffer become Buffer.allocUnsafeSlow(n) (DEP0030). A file that declares its own Buffer is REVIEW and left unchanged. The unused SlowBuffer import specifier is removed.',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  }, analyseSlowBuffer),
  defineRecipe({
    id: 'nexus.util-is-buffer',
    description: 'util.isBuffer(x) becomes Buffer.isBuffer(x) (DEP0049, removed in Node 23). Binding-aware. A file that declares its own Buffer, a destructured require, util[\'isBuffer\'] and a named import used as a value are REVIEW and left unchanged.',
    appliesTo: 23,
    risk: 'low',
    bankingSensitive: false,
  }, analyseUtilIsBuffer),
  defineRecipe({
    id: 'nexus.util-is-typeof',
    description: 'util.isString, isNumber, isBoolean, isSymbol, isFunction, isNull, isUndefined, isNullOrUndefined, isObject and isPrimitive (DEP0045 to DEP0058, removed in Node 23) become the typeof/null/undefined test they implemented. Only for one argument; the operand must be evaluated once (or be a bare identifier when the test reads it twice); an undeclared identifier is REVIEW. isDate, isError and isRegExp are never rewritten.',
    appliesTo: 23,
    risk: 'low',
    bankingSensitive: false,
  }, analyseUtilIsTypeof),
  defineRecipe({
    id: 'nexus.express-5',
    description: 'Express 4 -> 5 safe migrations: app.del/router.del -> .delete, res.sendfile -> .sendFile, and res.json(status, body) / res.send(status, body) -> res.status(status).json(body) / .send(body) inside Express route handlers; flags res.redirect("back") and "*" wildcards as REVIEW.',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  }, analyseExpress5),
  defineRecipe({
    id: 'nexus.fastify-5',
    description: 'Fastify 4 -> 5 migrations: positional fastify.listen(port[, host]) -> fastify.listen({ port[, host] }), req.connection -> req.socket, and REVIEW flag on reply.sent = true.',
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
  }, analyseFastify5),
  defineRecipe({
    id: 'nexus.jest-upgrade',
    description: 'Jest 29/30 upgrade migrations: jest.resetModuleRegistry() -> jest.resetModules() and expect(...).toThrowError(...) -> expect(...).toThrow(...) when not locally shadowed.',
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
  }, analyseJestUpgrade),
  defineRecipe({
    id: 'nexus.koa-next-upgrade',
    description: 'Koa & Next.js framework migrations: rewrites legacy Koa ctx.throw(msg, status) -> ctx.throw(status, msg) and flags next/legacy/image imports as REVIEW.',
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
  }, analyseKoaNextUpgrade),
  defineRecipe({
    id: 'nexus.nestjs-upgrade',
    description: 'NestJS 10 -> 11 compatibility checks: flags deprecated @nestjs/common CacheModule and NestFactory.create() bootstrap sites for Express 5/Fastify 5 route checks.',
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
  }, analyseNestJsUpgrade),
  defineRecipe({
    id: 'nexus.process-assert',
    description: 'Node.js DEP0100: rewrites process.assert(cond, msg?) -> assert.ok(cond, msg?) when an assert/node:assert binding exists; otherwise flags REVIEW.',
    appliesTo: 23,
    risk: 'low',
    bankingSensitive: false,
  }, analyseProcessAssert),
  defineRecipe({
    id: 'nexus.url-parse',
    description: 'Node.js DEP0169: rewrites single-argument url.parse("https://...") literals to new URL(...) when provably bound to node:url; dynamic or multi-arg calls stay REVIEW.',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  }, analyseUrlParse),
  ...T34_RECIPES,
  ...T35_RECIPES,
];

export function getRecipe(id: string): Recipe {
  const r = RECIPES.find((x) => x.id === id);
  if (!r) throw new Error(`Unknown recipe: ${id}. Run "nexus recipes" to list available recipes.`);
  return r;
}
